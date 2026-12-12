// Type scale: the look book's exact typography (font size, weight, line height, case, tracking, family) per text slot,
// measured from the PDF's own sample posts. Deterministic and free. The model is told these values AND they are written
// into the finished templates afterwards, so a model that "about" matched a size can never leave the kit off-scale.
import type { StyleSpec } from "./spec";
import type { PageGeometry } from "./geometry";
import type { KitOutput } from "./kit";
import { toBlocks, classify, classes, slotClass, type SkBlock } from "./skeleton";
import { editSlot } from "./autoalign";
import { fontVar } from "./kit";

export type SlotType = { px: number; weight?: number; lineHeight?: number; upper: boolean; tracked: boolean; fontRole?: string; kind: string };
export type TypeScale = {
  /** archetype id -> slot name (as in the spec) -> measured type */
  byArchetype: Record<string, Record<string, SlotType>>;
  /** role of text (headline, body, tag, cta, ...) -> median size across every sample post */
  roles: Record<string, { px: number; min: number; max: number; weight?: number; fontRole?: string; samples: number }>;
};

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const fontRoleOf = (name: string | undefined, spec: StyleSpec) => {
  if (!name) return undefined;
  const n = squash(name);
  return spec.fonts.find((f) => squash(f.family) === n || squash(f.family).includes(n) || n.includes(squash(f.family)))?.role;
};

/**
 * Pair the measured blocks of one sample post with the archetype's spec slots. Slot NAMES are the model's and vary freely
 * ("number", "option-a", "maths"), so pairing is by what each thing IS (headline / tag / cta / stamp / option list / body) and
 * reading order, and only where the counts agree. A group that does not line up is left unpaired rather than guessed: a wrong
 * size is worse than the template's own.
 */
function pair(blocks: SkBlock[], slots: { name: string; kind: string }[]): Map<string, SkBlock> {
  const out = new Map<string, SkBlock>();
  const live = blocks.filter((b) => !b.role.static && !b.role.furniture && !(b.boxed && b.role.name.startsWith("marker")) && !/^marker/.test(b.role.name));
  const cls = classes(blocks);
  for (const c of ["head", "tag", "cta", "stamp", "list", "body"] as const) {
    const bs = live.filter((b) => cls.get(b) === c).sort((a, z) => a.y - z.y || a.x - z.x), ss = slots.filter((s) => slotClass(s) === c);
    if (bs.length && bs.length === ss.length) ss.forEach((s, i) => out.set(s.name, bs[i]));
  }
  return out;
}

export function buildTypeScale(spec: StyleSpec, geoBy: Map<string, PageGeometry>): TypeScale {
  const byArchetype: TypeScale["byArchetype"] = {};
  const pool: Record<string, { px: number; weight?: number; fontRole?: string }[]> = {};
  for (const a of spec.archetypes) {
    const g = geoBy.get(a.id); if (!g) continue;
    const all = classify(toBlocks(g.lines.filter((l) => !l.rotationDeg), g.shapes), g.shapes);
    // a tilted stamp reaches us as many one-letter runs on a slope: they are not a text style of the template
    const fragKey = (b: SkBlock) => `${b.px}|${b.font}`, frags = new Map<string, number>();
    for (const b of all) if (!b.boxed && b.text.trim().length <= 6) frags.set(fragKey(b), (frags.get(fragKey(b)) ?? 0) + 1);
    const blocks = all.filter((b) => b.boxed || b.text.trim().length > 6 || (frags.get(fragKey(b)) ?? 0) < 4);
    const m = pair(blocks, a.slots), rec: Record<string, SlotType> = {};
    for (const [name, b] of m) {
      if (!(b.px >= 8)) continue;
      const fontRole = fontRoleOf(b.font, spec);
      rec[name] = { px: b.px, weight: b.weight, lineHeight: b.pitch && b.px ? Math.round((b.pitch / b.px) * 1000) / 1000 : undefined, upper: b.upper, tracked: b.tracked, fontRole, kind: b.role.kind };
      (pool[b.role.kind] ??= []).push({ px: b.px, weight: b.weight, fontRole });
    }
    byArchetype[a.id] = rec;
  }
  const roles: TypeScale["roles"] = {};
  for (const [k, v] of Object.entries(pool)) roles[k] = { px: median(v.map((x) => x.px)), min: Math.min(...v.map((x) => x.px)), max: Math.max(...v.map((x) => x.px)), weight: v.find((x) => x.weight)?.weight, fontRole: v.find((x) => x.fontRole)?.fontRole, samples: v.length };
  return { byArchetype, roles };
}

/** Prompt text: the measured scale, stated as requirements rather than hints. */
export function describeTypeScale(ts: TypeScale): string {
  const rows = Object.entries(ts.byArchetype).flatMap(([id, slots]) => Object.entries(slots).map(([name, t]) =>
    `- ${id} / ${name}: ${t.px}px${t.weight ? `, weight ${t.weight}` : ""}${t.lineHeight ? `, line-height ${t.lineHeight}` : ""}${t.upper ? ", UPPERCASE" : ""}${t.tracked ? ", letter-spaced" : ""}${t.fontRole ? `, font role "${t.fontRole}"` : ""}`));
  const roles = Object.entries(ts.roles).map(([k, r]) => `- ${k}: ${r.px}px typical (${r.min}-${r.max}px across the samples)`);
  if (!rows.length) return "";
  return `\n\n## TYPE SCALE (measured from the PDF; REQUIRED, not a suggestion)\nUse exactly these font sizes (px) for these slots; set data-max-size to the size given. Do not round, rescale or "improve" them. Headings, paragraphs, tags and call-to-action text each keep their own size from this list.\nBy role:\n${roles.join("\n")}\nBy slot:\n${rows.join("\n")}`;
}

/** Write the measured type into the finished templates (inline, so it wins over whatever the model put in the CSS). */
export function applyTypeScale(kit: KitOutput, ts: TypeScale, spec: StyleSpec, skip: Set<string> = new Set()): { kit: KitOutput; changes: string[] } {
  const changes: string[] = [];
  const out = kit.archetypes.map((a) => {
    const slots = ts.byArchetype[a.id]; if (!slots || skip.has(a.id)) return a;
    let html = a.html;
    for (const [name, t] of Object.entries(slots)) {
      if (!new RegExp(`data-slot=["']${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(html)) continue;
      const style: Record<string, string> = { "font-size": `${t.px}px` };
      if (t.weight) style["font-weight"] = String(t.weight);
      if (t.lineHeight && t.lineHeight >= 0.8 && t.lineHeight <= 2) style["line-height"] = String(t.lineHeight);
      if (t.upper) style["text-transform"] = "uppercase";
      const role = t.fontRole && spec.fonts.find((f) => f.role === t.fontRole);
      if (role) style["font-family"] = `var(${fontVar(role.role)})`;
      const next = editSlot(html, name, { style, data: { "data-max-size": t.px, "data-min-size": Math.max(10, Math.round(t.px * 0.6)) } });
      if (next !== html) { html = next; changes.push(`${a.id}/${name}: ${t.px}px${t.weight ? ` w${t.weight}` : ""}`); }
    }
    return { ...a, html };
  });
  return { kit: { ...kit, archetypes: out }, changes };
}

// ---------------------------------------------------------------------------------------------------------------------
// Detail audit: every text block measured on a sample post must be accounted for in that archetype's template, either as a
// slot, as furniture, or as static text in the HTML. Anything else is a detail the template silently lost.
const norm = (s: string) => s.toLowerCase().replace(/&amp;/g, "&").replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}]/gu, "");
export type AuditItem = { archetype: string; text: string; px: number; issue: string };

export function auditDetails(kit: KitOutput, spec: StyleSpec, geoBy: Map<string, PageGeometry>, ts: TypeScale): { items: AuditItem[]; checked: number } {
  const items: AuditItem[] = []; let checked = 0;
  for (const a of kit.archetypes) {
    const g = geoBy.get(a.id), sa = spec.archetypes.find((x) => x.id === a.id); if (!g || !sa) continue;
    const blocks = classify(toBlocks(g.lines.filter((l) => !l.rotationDeg), g.shapes), g.shapes);
    const cls = classes(blocks), htmlText = norm(a.html);
    const liveB = blocks.filter((b) => !b.role.static && !b.role.furniture && !/^marker/.test(b.role.name) && b.text.trim().length > 1);
    for (const c of ["head", "tag", "cta", "stamp", "list", "body"] as const) {
      const nb = liveB.filter((b) => cls.get(b) === c).length, ns = sa.slots.filter((x) => slotClass(x) === c).length;
      checked += nb;
      if (nb > ns) { const extra = liveB.filter((b) => cls.get(b) === c).slice(ns); for (const b of extra) items.push({ archetype: a.id, text: b.text, px: b.px, issue: `the sample shows ${nb} ${c} text block(s) but the template has ${ns} such slot(s)` }); }
    }
    for (const b of blocks) if (b.role.static && b.text.trim().length > 1 && !htmlText.includes(norm(b.text).slice(0, 24))) items.push({ archetype: a.id, text: b.text, px: b.px, issue: "fixed text of the sample post is missing from the template" });
    for (const [name, t] of Object.entries(ts.byArchetype[a.id] ?? {})) {
      const m = new RegExp(`data-slot=["']${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*?data-max-size=["']([\\d.]+)`).exec(a.html);
      if (!m) items.push({ archetype: a.id, text: name, px: t.px, issue: "slot is missing from the template or has no data-max-size" });
      else if (Math.abs(Number(m[1]) - t.px) > 1) items.push({ archetype: a.id, text: name, px: t.px, issue: `template size ${m[1]}px differs from the look book's ${t.px}px` });
    }
  }
  return { items, checked };
}

/** Sizes of the look book's own type specimens (the TYPE page), per font family: what the designer chose to show. */
export async function typeSpecimens(pdf: string, pages: number[]): Promise<{ family: string; px: number; sample: string }[]> {
  const { execFile } = await import("node:child_process"); const { promisify } = await import("node:util");
  const out: { family: string; px: number; sample: string }[] = [];
  for (const p of pages) {
    try {
      const xml = (await promisify(execFile)("pdftohtml", ["-xml", "-stdout", "-zoom", "1", "-i", "-f", String(p), "-l", String(p), pdf], { maxBuffer: 64 * 1024 * 1024 })).stdout;
      const specs = new Map<string, { size: number; family: string }>();
      for (const m of xml.matchAll(/<fontspec id="(\d+)" size="(\d+)" family="([^"]*)"/g)) specs.set(m[1], { size: Number(m[2]), family: m[3].replace(/^[A-Z]{6}\+/, "") });
      for (const m of xml.matchAll(/<text [^>]*font="(\d+)">([\s\S]*?)<\/text>/g)) { const f = specs.get(m[1]), t = m[2].replace(/<[^>]+>/g, "").trim(); if (f && t.length > 3) out.push({ family: f.family, px: f.size, sample: t.slice(0, 50) }); }
    } catch { /* optional */ }
  }
  return out;
}
