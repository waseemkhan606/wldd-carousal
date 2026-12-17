// Admin CLI for brand packages. Run from the project folder:  pnpm brand <command>
//   ingest "<Brand name>" <file.pdf>   read a look book, build its templates, write the package to brands/<slug>/
//   rebuild <slug>                      rebuild a package's templates from its PDF and its saved spec
//   check [slug]                        render every template from the package alone and report problems and fidelity
//   verify                              exit 1 if any package is incomplete, fails to render, or is below its fidelity threshold
//   list                                packages and scores
// Ingest and rebuild work in a scratch folder (data/work) and only write brands/<slug>/ when they finish.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd(), WORK = path.resolve(ROOT, "data", "work");
const DEFAULT_MIN = Number(process.env.BRAND_MIN_FIDELITY) || 85;
const say = (...a: unknown[]) => console.log(...a);
const fail = (m: string): never => { console.error(m); process.exit(1); };

function copyDir(src: string, dst: string, skip: (rel: string) => boolean = () => false, rel = "") {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const r = path.posix.join(rel, e.name); if (skip(r)) continue;
    e.isDirectory() ? copyDir(path.join(src, e.name), path.join(dst, e.name), skip, r) : fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}

/** Write a finished work look book into brands/<slug>/ (replacing what was there). Nothing is written unless the whole package is complete. */
async function writePackage(lookbookId: number) {
  const { getLookbook, getBrand } = await import("../lib/db/repo");
  const { readPackage } = await import("../lib/packages");
  const lb = getLookbook(lookbookId)!, brand = getBrand(lb.brand_id)!;
  if (!lb.kit_path || !lb.spec_json) fail("The build did not produce a template kit; nothing was written.");
  const final = path.join(ROOT, "brands", brand.slug), tmp = path.join(ROOT, "brands", `.${brand.slug}.tmp`);
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  const base = path.dirname(lb.kit_path!);
  fs.copyFileSync(lb.source_path, path.join(tmp, "source.pdf"));
  fs.writeFileSync(path.join(tmp, "spec.json"), JSON.stringify(JSON.parse(lb.spec_json!), null, 2));
  copyDir(lb.kit_path!, path.join(tmp, "kit"), (r) => r.startsWith("compare") || r.endsWith(".undo.json"));
  for (const d of ["assets", "fonts"]) if (fs.existsSync(path.join(base, d))) copyDir(path.join(base, d), path.join(tmp, d));
  if (fs.existsSync(path.join(base, "anatomy.json"))) fs.copyFileSync(path.join(base, "anatomy.json"), path.join(tmp, "anatomy.json"));
  let prev: any = {}; try { prev = JSON.parse(fs.readFileSync(path.join(final, "brand.json"), "utf8")); } catch { /* new brand */ }
  fs.writeFileSync(path.join(tmp, "brand.json"), JSON.stringify({ name: brand.name, slug: brand.slug, version: lb.version, ...(prev.minFidelity ? { minFidelity: prev.minFidelity } : {}), builtAt: new Date().toISOString() }, null, 2));
  const info = readPackage(tmp);
  if (!info || info.problems.length) { fs.rmSync(tmp, { recursive: true, force: true }); fail(`The package is incomplete, so nothing was written: ${info?.problems.join("; ") ?? "unreadable"}`); }
  fs.rmSync(final, { recursive: true, force: true }); fs.renameSync(tmp, final);
  say(`\nPackage written: brands/${brand.slug}  (${info!.templates} templates, average ${info!.fidelity}, weakest ${info!.minTemplate})`);
  say(`Next: pnpm admin  -> review/fix templates, then  pnpm brand verify  and commit brands/${brand.slug}.`);
}

async function workEnv() {
  process.env.DATA_DIR = WORK; fs.mkdirSync(WORK, { recursive: true });
  const { bootstrapAuth } = await import("../lib/auth/store"), { setSetting } = await import("../lib/db/settings");
  bootstrapAuth();
  if (process.env.OPENROUTER_API_KEY) setSetting("key.openrouter", process.env.OPENROUTER_API_KEY);
  if (process.env.GEMINI_API_KEY) setSetting("key.gemini", process.env.GEMINI_API_KEY);
}

async function ingest(name?: string, pdf?: string) {
  if (!name || !pdf) fail('Usage: pnpm brand ingest "Brand name" file.pdf');
  if (!fs.existsSync(pdf!)) fail(`File not found: ${pdf}`);
  if (!process.env.OPENROUTER_API_KEY && !process.env.GEMINI_API_KEY) fail("Set OPENROUTER_API_KEY (or GEMINI_API_KEY) in the environment for this run: ingest uses a vision model.");
  await workEnv();
  const { createBrand, addLookbook, listBrands, listLookbooks, slugify } = await import("../lib/db/repo");
  const { ingestLookbook } = await import("../lib/ingest/run"), { closeBrowser } = await import("../lib/render/renderer");
  if (fs.existsSync(path.join(ROOT, "brands", slugify(name!))) && !process.argv.includes("--force")) fail(`brands/${slugify(name!)} already exists. Use "pnpm brand rebuild ${slugify(name!)}" to rebuild it, or add --force to ingest from scratch.`);
  const existing = listBrands().find((b) => b.name === name);
  const lb = existing ? listLookbooks(existing.id)[0] : addLookbook(createBrand(name!).id, fs.readFileSync(pdf!));
  const r = await ingestLookbook(lb.id, (s, d) => console.error(`[${s}] ${d ?? ""}`), { force: process.argv.includes("--force") });
  say("warnings:", r.warnings, "\ncost usd:", r.costUsd);
  await writePackage(lb.id); await closeBrowser();
}

async function rebuild(slug?: string) {
  if (!slug) fail("Usage: pnpm brand rebuild <slug>");
  const src = path.join(ROOT, "brands", slug!);
  if (!fs.existsSync(path.join(src, "spec.json"))) fail(`No package at brands/${slug}`);
  if (!process.env.OPENROUTER_API_KEY && !process.env.GEMINI_API_KEY) fail("Set OPENROUTER_API_KEY (or GEMINI_API_KEY) for this run: the rebuild uses a vision model to judge fidelity.");
  say("Note: a rebuild regenerates the templates from the PDF and the saved spec. Template fixes made with instructions in the admin screen are replaced.");
  await workEnv();
  const { db } = await import("../lib/db"), { createBrand, addLookbook } = await import("../lib/db/repo");
  const { compileKit } = await import("../lib/ingest/compile"), { closeBrowser } = await import("../lib/render/renderer");
  const meta = JSON.parse(fs.readFileSync(path.join(src, "brand.json"), "utf8"));
  db().prepare("DELETE FROM brands WHERE slug=?").run(slug); fs.rmSync(path.join(WORK, "brands", slug!), { recursive: true, force: true });
  const brand = createBrand(meta.name); if (brand.slug !== slug) fail(`Brand name "${meta.name}" maps to slug "${brand.slug}", not "${slug}". Fix brand.json.`);
  const lb = addLookbook(brand.id, fs.readFileSync(path.join(src, "source.pdf")));
  db().prepare("UPDATE lookbooks SET spec_json=?, status='spec_ready' WHERE id=?").run(fs.readFileSync(path.join(src, "spec.json"), "utf8"), lb.id);
  const r = await compileKit(lb.id, (s, d) => console.error(`[${s}] ${d ?? ""}`), { reuse: false });
  say("fidelity:", r.score, "warnings:", r.warnings, "cost usd:", r.costUsd);
  await writePackage(lb.id); await closeBrowser();
}

type Row = { slug: string; ok: boolean; lines: string[] };
async function checkOne(p: import("../lib/packages").PackageInfo, render: boolean): Promise<Row> {
  const lines: string[] = []; let ok = !p.problems.length; const min = p.minFidelity ?? DEFAULT_MIN;
  for (const x of p.problems) lines.push(`  PROBLEM  ${x}`);
  if (render && !p.problems.length) {
    const { renderSlide } = await import("../lib/render/renderer"), kitDir = path.join(p.dir, "kit"), manifest = JSON.parse(fs.readFileSync(path.join(kitDir, "manifest.json"), "utf8"));
    for (const a of manifest.archetypes) {
      const r = await renderSlide({ kitDir, manifest, archetypeId: a.id, slots: a.sample_slots ?? {}, vars: { idx: 2, total: 6, handle: "@brand", brand: p.name }, polish: true });
      const bad = r.problems.filter((x) => !/^Furniture/.test(x));
      if (bad.length) { ok = false; lines.push(`  RENDER   ${a.id}: ${bad.join(" | ")}`); }
    }
  }
  for (const [k, v] of Object.entries(p.perTemplate)) { const pass = v >= min; if (!pass) ok = false; lines.push(`  ${pass ? "ok      " : "BELOW   "} ${k.padEnd(28)} ${v}${pass ? "" : `  (< ${min})`}`); }
  if (!Object.keys(p.perTemplate).length) { ok = false; lines.push("  PROBLEM  no per-template fidelity scores in kit/report.json"); }
  return { slug: p.slug, ok, lines };
}

async function check(slug?: string, strict = false) {
  const { listPackages } = await import("../lib/packages"), { closeBrowser } = await import("../lib/render/renderer");
  const pk = listPackages().filter((p) => !slug || p.slug === slug); if (!pk.length) fail(slug ? `No package "${slug}"` : "No packages in brands/");
  let all = true;
  for (const p of pk) { const r = await checkOne(p, true); say(`\n${r.ok ? "PASS" : "FAIL"}  ${p.name} (${p.slug})  threshold ${p.minFidelity ?? DEFAULT_MIN}`); r.lines.forEach((l) => say(l)); all = all && r.ok; }
  await closeBrowser();
  say("\nFidelity numbers are from the last ingest/rebuild (pixel + layout match against the PDF page); renders above are re-run now from the package alone.");
  if (strict && !all) process.exit(1);
}

async function list() {
  const { listPackages } = await import("../lib/packages");
  for (const p of listPackages()) say(`${p.slug.padEnd(28)} v${p.version}  ${String(p.templates).padStart(2)} templates  avg ${p.fidelity ?? "?"}  weakest ${p.minTemplate ?? "?"}  ${p.problems.length ? "INCOMPLETE: " + p.problems.join("; ") : ""}`);
}

(async () => {
  const [cmd, ...a] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
  if (cmd === "ingest") await ingest(a[0], a[1]);
  else if (cmd === "rebuild") await rebuild(a[0]);
  else if (cmd === "check") await check(a[0]);
  else if (cmd === "verify") await check(undefined, true);
  else if (cmd === "list") await list();
  else say('Commands: ingest "<Brand name>" <file.pdf> | rebuild <slug> | check [slug] | verify | list');
  process.exit(0);
})().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
