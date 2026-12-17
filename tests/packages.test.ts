import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.BRANDS_DIR = path.join(tmp, "brands");
const realSpec = fs.readFileSync(path.join(process.cwd(), "brands/microlearningmastery/spec.json"), "utf8");

function makePkg(slug: string, opts: { noPdf?: boolean; noKit?: boolean; version?: number } = {}) {
  const d = path.join(process.env.BRANDS_DIR!, slug); fs.mkdirSync(path.join(d, "kit", "archetypes"), { recursive: true });
  fs.writeFileSync(path.join(d, "brand.json"), JSON.stringify({ name: slug.toUpperCase(), slug, version: opts.version ?? 1 }));
  if (!opts.noPdf) fs.writeFileSync(path.join(d, "source.pdf"), "%PDF-1.4");
  fs.writeFileSync(path.join(d, "spec.json"), realSpec);
  if (!opts.noKit) {
    fs.writeFileSync(path.join(d, "kit", "manifest.json"), JSON.stringify({ archetypes: [{ id: "a", file: "archetypes/a.html", slots: [] }] }));
    fs.writeFileSync(path.join(d, "kit", "archetypes", "a.html"), "<div></div>");
    fs.writeFileSync(path.join(d, "kit", "report.json"), JSON.stringify({ score: 90, perArchetype: { a: { score: 88 } } }));
  }
  return d;
}

describe("brand packages", () => {
  let P: typeof import("../lib/packages"), repo: typeof import("../lib/db/repo"), dbm: typeof import("../lib/db");
  beforeAll(async () => { P = await import("../lib/packages"); repo = await import("../lib/db/repo"); dbm = await import("../lib/db"); });

  it("reads a complete package and reports per-template scores", () => {
    const p = P.readPackage(makePkg("good"))!;
    expect(p.problems).toEqual([]); expect(p.perTemplate).toEqual({ a: 88 }); expect(p.minTemplate).toBe(88); expect(p.templates).toBe(1);
  });
  it("reports what is missing and does not load an incomplete package", () => {
    expect(P.readPackage(makePkg("nopdf", { noPdf: true }))!.problems.join()).toMatch(/source\.pdf/);
    expect(P.readPackage(makePkg("nokit", { noKit: true }))!.problems.join()).toMatch(/manifest/);
    const r = P.syncPackages();
    expect(r.skipped.map((s) => s.slug).sort()).toEqual(["nokit", "nopdf"]); expect(r.synced).toContain("good");
    expect(dbm.db().prepare("SELECT 1 FROM brands WHERE slug='nopdf'").get()).toBeUndefined();
  });
  it("attaches to the brand and look book that already exist, so earlier carousels keep working", () => {
    const b = repo.createBrand("OLD BRAND"); const d = dbm.db();
    d.prepare("INSERT INTO lookbooks(brand_id,version,is_active,source_path,status) VALUES(?,?,1,'/old/source.pdf','ready')").run(b.id, 1);
    const lbId = (d.prepare("SELECT id FROM lookbooks WHERE brand_id=?").get(b.id) as any).id;
    makePkg("old-brand"); P.syncPackages(); P.syncPackages(); // twice: idempotent
    const rows = d.prepare("SELECT id, managed, kit_path, is_active, fidelity_score FROM lookbooks WHERE brand_id=?").all(b.id) as any[];
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ id: lbId, managed: 1, is_active: 1, fidelity_score: 90 });
    expect(rows[0].kit_path).toBe(path.join(process.env.BRANDS_DIR!, "old-brand", "kit"));
    expect(repo.getLookbook(lbId)!.kit_path).toBe(rows[0].kit_path); // not re-based onto the data folder
  });
  it("closes in-place rebuilds of a package", () => {
    const id = (dbm.db().prepare("SELECT l.id FROM lookbooks l JOIN brands b ON b.id=l.brand_id WHERE b.slug='good'").get() as any).id;
    expect(P.managedGuard(id)).toMatch(/brand package/);
  });
});

describe("retiring a brand through git", () => {
  it("removes a listed brand with its carousels, but never one that has a package", async () => {
    const P = await import("../lib/packages"), repo = await import("../lib/db/repo"), car = await import("../lib/db/carousels"), { db } = await import("../lib/db");
    const b = repo.createBrand("Retire Me"); db().prepare("INSERT INTO lookbooks(brand_id,version,is_active,source_path,status) VALUES(?,?,1,'/x.pdf','ready')").run(b.id, 1);
    const lb = (db().prepare("SELECT id FROM lookbooks WHERE brand_id=?").get(b.id) as any).id; car.createCarousel(b.id, lb, "t", 3, "hinglish");
    fs.writeFileSync(path.join(process.env.BRANDS_DIR!, "retired.json"), JSON.stringify(["retire-me", "good"]));
    P.syncPackages();
    expect(db().prepare("SELECT 1 FROM brands WHERE slug='retire-me'").get()).toBeUndefined();
    expect(db().prepare("SELECT 1 FROM carousels WHERE brand_id=?").get(b.id)).toBeUndefined();
    expect(db().prepare("SELECT 1 FROM brands WHERE slug='good'").get()).toBeDefined();
  });
});
