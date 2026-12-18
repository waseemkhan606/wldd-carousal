import path from "node:path";
import { db } from "./index";
import { brandDir, getBrand, getLookbook } from "./repo";

export type Lang = "en" | "hi" | "hinglish";
/** A slide that needs a picture from outside (a poster, a person, a product, a screenshot): what to provide, and once provided, the file and where it sits on the slide (px, 1080x1350). */
export type SlideImage = { brief: string; file?: string; box?: { x: number; y: number; w: number; h: number }; fit?: "cover" | "contain" };
/** Post-generation typography the owner sets per text box. Every field is optional; absent means "as the template designed it". */
export type SlotStyle = { font?: string; size?: number; align?: "left" | "center" | "right"; color?: string; weight?: number; italic?: boolean; upper?: boolean; spacing?: number; lineHeight?: number; dx?: number; dy?: number };
export const SLOT_STYLE_KEYS = ["font", "size", "align", "color", "weight", "italic", "upper", "spacing", "lineHeight", "dx", "dy"] as const;
/** Check and clean one style object. Unknown keys and out-of-range values are rejected loudly (never silently kept). */
export function cleanSlotStyle(raw: unknown, fonts: string[]): SlotStyle {
  if (!raw || typeof raw !== "object") throw new Error("Style must be an object.");
  const r = raw as Record<string, unknown>, out: SlotStyle = {};
  for (const k of Object.keys(r)) if (!(SLOT_STYLE_KEYS as readonly string[]).includes(k)) throw new Error(`Unknown style setting "${k}".`);
  const num = (k: string, lo: number, hi: number) => { const v = r[k]; if (v === undefined || v === null || v === "") return undefined; const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${k} must be between ${lo} and ${hi}.`); return n; };
  if (r.font !== undefined && r.font !== null && r.font !== "") { if (typeof r.font !== "string" || !fonts.includes(r.font)) throw new Error("That font is not one of this look book's fonts."); out.font = r.font; }
  const size = num("size", 10, 400); if (size !== undefined) out.size = size;
  if (r.align !== undefined && r.align !== null && r.align !== "") { if (!["left", "center", "right"].includes(String(r.align))) throw new Error("align must be left, center or right."); out.align = r.align as SlotStyle["align"]; }
  if (r.color !== undefined && r.color !== null && r.color !== "") { if (typeof r.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(r.color)) throw new Error("color must be a hex colour like #1a2b3c."); out.color = r.color.toLowerCase(); }
  const weight = num("weight", 100, 900); if (weight !== undefined) out.weight = Math.round(weight / 100) * 100;
  if (r.italic === true) out.italic = true; if (r.upper === true) out.upper = true;
  const spacing = num("spacing", -0.1, 0.5); if (spacing !== undefined) out.spacing = spacing;
  const lh = num("lineHeight", 0.7, 2.5); if (lh !== undefined) out.lineHeight = lh;
  const dx = num("dx", -600, 600); if (dx !== undefined) out.dx = Math.round(dx);
  const dy = num("dy", -600, 600); if (dy !== undefined) out.dy = Math.round(dy);
  return out;
}
export type SlideCopy = { idx: number; archetype: string; slots: Record<string, string>; overrides?: { instagram?: Record<string, string>; linkedin?: Record<string, string> }; image?: SlideImage; art?: { svg: string; subject?: string }; styles?: Record<string, SlotStyle> };
/** The slides that still wait for their picture. */
export const imagesPending = (copy: { slides: SlideCopy[] } | null | undefined): number[] => (copy?.slides ?? []).filter((s) => s.image && !s.image.file).map((s) => s.idx);
export type Captions = { instagram: { text: string; hashtags: string[] }; linkedin: { text: string; hashtags: string[] } };
export type CopyData = { slides: SlideCopy[]; captions: Captions; sources_note?: string; format?: string; cover?: { considered: number; picked: number; angle?: string; reason: string } };
export type Flags = Record<string, string[]>; // slide idx -> human-readable issues the user can fix inline
export type ReviewCache = { at: string; hash: string; results: Record<string, { status: "pass" | "fail" | "unclear"; evidence: string; slides?: number[]; fix?: string }> };
export type RenderInfo = { slots: Record<string, { kind: string; ff: string; color: string; size: number; bg?: string; bd?: string }>; furniture: string[]; furnitureMisplaced: string[]; collisions: string[]; rootBg: string };
export type CarouselRow = { id: number; brand_id: number; lookbook_id: number; topic: string; n_slides: number; language: Lang; status: string; created_at: string; copy: CopyData | null; flags: Flags; review: ReviewCache | null };
export type SlideRow = { id: number; carousel_id: number; idx: number; archetype: string; png_ig: string | null; png_li: string | null; version: number };

export const carouselDir = (brandSlug: string, id: number) => path.join(brandDir(brandSlug), "carousels", String(id));

export function createCarousel(brandId: number, lookbookId: number, topic: string, n: number, language: Lang): number {
  return Number(db().prepare("INSERT INTO carousels(brand_id,lookbook_id,topic,n_slides,language,status) VALUES(?,?,?,?,?,'planning')").run(brandId, lookbookId, topic, n, language).lastInsertRowid);
}
export function getCarousel(id: number): CarouselRow | undefined {
  const r = db().prepare("SELECT * FROM carousels WHERE id=?").get(id) as any;
  if (!r) return undefined;
  return { ...r, copy: r.copy_json ? JSON.parse(r.copy_json) : null, flags: r.plan_json ? (JSON.parse(r.plan_json).flags ?? {}) : {}, review: r.plan_json ? (JSON.parse(r.plan_json).review ?? null) : null };
}
export function saveCopy(id: number, copy: CopyData, flags: Flags) {
  const prev = db().prepare("SELECT plan_json FROM carousels WHERE id=?").get(id) as { plan_json: string | null } | undefined;
  const review = prev?.plan_json ? JSON.parse(prev.plan_json).review : undefined; // keep the AI review across edits (it is marked stale by hash)
  db().prepare("UPDATE carousels SET copy_json=?, plan_json=? WHERE id=?").run(JSON.stringify(copy), JSON.stringify({ archetypes: copy.slides.map((s) => s.archetype), flags, review }), id);
}
export function saveReview(id: number, review: ReviewCache) {
  const prev = db().prepare("SELECT plan_json FROM carousels WHERE id=?").get(id) as { plan_json: string | null };
  const plan = prev.plan_json ? JSON.parse(prev.plan_json) : {};
  db().prepare("UPDATE carousels SET plan_json=? WHERE id=?").run(JSON.stringify({ ...plan, review }), id);
}
export function setRenderInfo(carouselId: number, idx: number, info: Partial<Record<"instagram" | "linkedin", RenderInfo>>) {
  db().prepare("UPDATE slides SET render_json=? WHERE carousel_id=? AND idx=?").run(JSON.stringify(info), carouselId, idx);
}
export const getRenderInfo = (carouselId: number): Record<number, Partial<Record<"instagram" | "linkedin", RenderInfo>>> =>
  Object.fromEntries((db().prepare("SELECT idx, render_json FROM slides WHERE carousel_id=?").all(carouselId) as { idx: number; render_json: string | null }[]).filter((r) => r.render_json).map((r) => [r.idx, JSON.parse(r.render_json!)]));
export const setStatus = (id: number, status: string) => db().prepare("UPDATE carousels SET status=? WHERE id=?").run(status, id);
export const listSlides = (carouselId: number) => db().prepare("SELECT id,carousel_id,idx,archetype,png_ig,png_li,version FROM slides WHERE carousel_id=? ORDER BY idx").all(carouselId) as SlideRow[];
export const getSlide = (id: number) => db().prepare("SELECT id,carousel_id,idx,archetype,png_ig,png_li,version FROM slides WHERE id=?").get(id) as SlideRow | undefined;
export function upsertSlide(carouselId: number, idx: number, archetype: string, pngIg: string, pngLi: string, overrides: unknown) {
  db().prepare(`INSERT INTO slides(carousel_id,idx,archetype,platform_overrides_json,png_ig,png_li,version) VALUES(?,?,?,?,?,?,1)
    ON CONFLICT(carousel_id,idx) DO UPDATE SET archetype=excluded.archetype, platform_overrides_json=excluded.platform_overrides_json, png_ig=excluded.png_ig, png_li=excluded.png_li, version=version+1`).run(carouselId, idx, archetype, JSON.stringify(overrides ?? null), pngIg, pngLi);
}
export const deleteCarousel = (id: number) => db().prepare("DELETE FROM carousels WHERE id=?").run(id);
export { getBrand, getLookbook };
