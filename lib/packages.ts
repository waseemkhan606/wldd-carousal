// Brand packages: each brand lives in its own folder under brands/ (committed to git), made and checked by the admin CLI.
// The running app treats them as read-only inputs: at start-up each package is registered in the database so carousels can point at it.
//   brands/<slug>/brand.json   name, slug, version, minFidelity (optional)
//   brands/<slug>/source.pdf   the look book
//   brands/<slug>/spec.json    this brand's rules (style spec, copy limits, slide types)
//   brands/<slug>/kit/         this brand's templates (html, css, manifest, previews, fidelity report)
//   brands/<slug>/assets/ fonts/   plates, logo, font files the templates use
import fs from "node:fs";
import path from "node:path";
import { db } from "./db";
import { StyleSpec } from "./ingest/spec";
import { deleteBrand } from "./db/repo";

export const PACKAGES_DIR = process.env.BRANDS_DIR ? path.resolve(process.env.BRANDS_DIR) : path.resolve(process.cwd(), "brands");
export const isAdminMode = () => process.env.ADMIN_MODE === "1";
export const inPackages = (p: string) => p === PACKAGES_DIR || p.startsWith(PACKAGES_DIR + path.sep);

export type PackageInfo = { slug: string; dir: string; name: string; version: number; minFidelity: number | null; problems: string[]; fidelity: number | null; minTemplate: number | null; perTemplate: Record<string, number>; templates: number };

const readJson = (f: string) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

/** Read one package folder and say whether it is complete. */
export function readPackage(dir: string): PackageInfo | null {
  const meta = readJson(path.join(dir, "brand.json"));
  if (!meta || typeof meta.name !== "string" || typeof meta.slug !== "string") return null;
  const problems: string[] = [];
  if (meta.slug !== path.basename(dir)) problems.push(`brand.json slug "${meta.slug}" does not match the folder name`);
  if (!fs.existsSync(path.join(dir, "source.pdf"))) problems.push("source.pdf is missing");
  const spec = readJson(path.join(dir, "spec.json"));
  if (!spec) problems.push("spec.json is missing or unreadable"); else { const r = StyleSpec.safeParse(spec); if (!r.success) problems.push("spec.json does not match the style spec format"); }
  const manifest = readJson(path.join(dir, "kit", "manifest.json"));
  if (!manifest) problems.push("kit/manifest.json is missing");
  else for (const a of manifest.archetypes ?? []) if (!fs.existsSync(path.join(dir, "kit", a.file))) problems.push(`template file ${a.file} is missing`);
  const rep = readJson(path.join(dir, "kit", "report.json"));
  const per: Record<string, number> = {};
  for (const [k, v] of Object.entries<any>(rep?.perArchetype ?? {})) if (typeof v?.score === "number") per[k] = Math.round(v.score * 10) / 10;
  const scores = Object.values(per);
  return {
    slug: meta.slug, dir, name: meta.name, version: Number(meta.version) || 1, minFidelity: typeof meta.minFidelity === "number" ? meta.minFidelity : null, problems,
    fidelity: typeof rep?.score === "number" ? Math.round(rep.score * 10) / 10 : null, minTemplate: scores.length ? Math.min(...scores) : null, perTemplate: per, templates: (manifest?.archetypes ?? []).length,
  };
}

export function listPackages(): PackageInfo[] {
  if (!fs.existsSync(PACKAGES_DIR)) return [];
  return fs.readdirSync(PACKAGES_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => readPackage(path.join(PACKAGES_DIR, e.name))).filter((p): p is PackageInfo => !!p);
}

/**
 * Register every complete package in the database. A package updates the brand/look book that has the same slug and version
 * (so carousels made earlier keep working) or creates them. Incomplete packages are skipped and reported, never half-loaded.
 */
export function syncPackages(): { synced: string[]; skipped: { slug: string; problems: string[] }[] } {
  const d = db(), synced: string[] = [], skipped: { slug: string; problems: string[] }[] = [];
  try { d.exec("ALTER TABLE lookbooks ADD COLUMN managed INTEGER NOT NULL DEFAULT 0"); } catch { /* already there */ }
  for (const p of listPackages()) {
    if (p.problems.length) { skipped.push({ slug: p.slug, problems: p.problems }); continue; }
    const specText = fs.readFileSync(path.join(p.dir, "spec.json"), "utf8"), kit = path.join(p.dir, "kit"), source = path.join(p.dir, "source.pdf");
    const score = p.fidelity === null ? null : Math.round(p.fidelity);
    d.transaction(() => {
      let brand = d.prepare("SELECT id FROM brands WHERE slug=?").get(p.slug) as { id: number } | undefined;
      if (!brand) { const r = d.prepare("INSERT INTO brands(name,slug) VALUES(?,?)").run(p.name, p.slug); brand = { id: Number(r.lastInsertRowid) }; }
      const lb = d.prepare("SELECT id FROM lookbooks WHERE brand_id=? AND version=?").get(brand.id, p.version) as { id: number } | undefined;
      if (lb) d.prepare("UPDATE lookbooks SET source_path=?, spec_json=?, kit_path=?, fidelity_score=?, status='ready', managed=1 WHERE id=?").run(source, specText, kit, score, lb.id);
      else d.prepare("INSERT INTO lookbooks(brand_id,version,is_active,source_path,spec_json,kit_path,fidelity_score,status,managed) VALUES(?,?,0,?,?,?,?,'ready',1)").run(brand.id, p.version, source, specText, kit, score);
      const top = (d.prepare("SELECT MAX(version) v FROM lookbooks WHERE brand_id=? AND managed=1").get(brand.id) as { v: number }).v;
      d.prepare("UPDATE lookbooks SET is_active=(version=?) WHERE brand_id=? AND managed=1").run(top, brand.id);
      d.prepare("UPDATE lookbooks SET is_active=0 WHERE brand_id=? AND managed=0 AND EXISTS (SELECT 1 FROM lookbooks WHERE brand_id=? AND managed=1 AND is_active=1)").run(brand.id, brand.id);
    })();
    synced.push(p.slug);
  }
  retireBrands(synced);
  return { synced, skipped };
}

/**
 * brands/retired.json lists brand slugs to remove from the app (their carousels and files go with them). It is how a brand that is not
 * (or no longer) a package gets taken off the live site through git. A slug that has a package folder is never removed.
 */
export function retireBrands(keep: string[]): string[] {
  const list = readJson(path.join(PACKAGES_DIR, "retired.json"));
  if (!Array.isArray(list)) return [];
  const gone: string[] = [];
  for (const slug of list.map(String)) {
    if (keep.includes(slug) || fs.existsSync(path.join(PACKAGES_DIR, slug, "brand.json"))) continue;
    const b = db().prepare("SELECT id FROM brands WHERE slug=?").get(slug) as { id: number } | undefined;
    if (!b) continue;
    deleteBrand(b.id); gone.push(slug); console.log(`[boot] retired brand "${slug}" (listed in brands/retired.json)`);
  }
  return gone;
}

/** When the admin edits a managed look book's spec in the app, the package file is the source of truth: write it through. */
export function writeSpecThrough(lookbookId: number, specJson: string) {
  const r = db().prepare("SELECT l.managed m, l.kit_path k FROM lookbooks l WHERE l.id=?").get(lookbookId) as { m?: number; k?: string } | undefined;
  if (r?.m && r.k && inPackages(r.k)) fs.writeFileSync(path.join(path.dirname(r.k), "spec.json"), specJson);
}

/** Look books that come from a package are changed with the admin CLI (ingest, rebuild, publish), never rebuilt in place by the app. */
export function managedGuard(lookbookId: number): string | null {
  const r = db().prepare("SELECT managed m FROM lookbooks WHERE id=?").get(lookbookId) as { m?: number } | undefined;
  return r?.m ? "This look book is a brand package. Rebuild it with the admin CLI (pnpm brand rebuild <brand>) and publish it; templates can still be fixed with instructions in the admin screen." : null;
}
export const isManaged = (lookbookId: number) => managedGuard(lookbookId) !== null;
