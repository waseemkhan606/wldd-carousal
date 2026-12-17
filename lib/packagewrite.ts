// Write a finished look book into brands/<slug>/ as a brand package (shared by the admin CLI and the admin screen).
import fs from "node:fs";
import path from "node:path";
import { getLookbook, getBrand } from "./db/repo";
import { readPackage, PACKAGES_DIR } from "./packages";

const say = (...a: unknown[]) => console.log(...a);
const fail = (m: string): never => { throw new Error(m); };

function copyDir(src: string, dst: string, skip: (rel: string) => boolean = () => false, rel = "") {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const r = path.posix.join(rel, e.name); if (skip(r)) continue;
    e.isDirectory() ? copyDir(path.join(src, e.name), path.join(dst, e.name), skip, r) : fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}

/** Write a finished work look book into brands/<slug>/ (replacing what was there). Nothing is written unless the whole package is complete. */
export async function writePackage(lookbookId: number) {
  const lb = getLookbook(lookbookId)!, brand = getBrand(lb.brand_id)!;
  if (!lb.kit_path || !lb.spec_json) fail("The build did not produce a template kit; nothing was written.");
  const final = path.join(PACKAGES_DIR, brand.slug), tmp = path.join(PACKAGES_DIR, `.${brand.slug}.tmp`);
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

