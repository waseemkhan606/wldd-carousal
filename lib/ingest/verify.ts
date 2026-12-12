// End-of-ingest self-check: every text line measured on a sample post is compared, pixel for pixel, with the same line in the finished
// template's render. Lines that do not match are diagnosed (weight, size, position), repaired by trying alternatives and KEEPING only
// what measurably improves the match, and whatever stays different is reported by name, never silently shipped.
import sharp from "sharp";
import type { StyleSpec } from "./spec";
import type { PageGeometry } from "./geometry";
import type { KitOutput } from "./kit";
import type { RenderDiag } from "../render/renderer";
import { regionMask, compareMasks } from "./inkmatch";
import { editSlot } from "./autoalign";

export type Rendered = Record<string, { png: Buffer; diag: RenderDiag }>;
export type LineCheck = { archetype: string; text: string; slot?: string; iou: number; ink: number; wr: number; hr: number; refW: number; n: number; verdict: "ok" | "weight" | "size" | "position" | "missing" };
const OK = 0.35; // two correct renderings of the same text rarely exceed ~0.6 at this resolution (hinting, anti-aliasing, optical-size cuts)
const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 1; };

async function raw(png: Buffer) { const r = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: r.data, W: r.info.width, H: r.info.height }; }

/** Per-line comparison of one archetype's render with its sample post. */
export async function checkArchetype(id: string, g: PageGeometry, rendered: { png: Buffer; diag: RenderDiag }): Promise<LineCheck[]> {
  const ref = await raw(g.referencePng), got = await raw(rendered.png), out: LineCheck[] = [];
  const slots = Object.entries(rendered.diag.slots ?? {});
  for (const l of g.lines) {
    if (l.text.trim().length < 2 || l.rotationDeg) continue;
    const a = regionMask(ref.data, ref.W, ref.H, l, 8), b = regionMask(got.data, got.W, got.H, l, 11), m = compareMasks(a, b);
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2, slot = slots.find(([, s]) => s.rect && cx >= s.rect.x - 6 && cx <= s.rect.x + s.rect.w + 6 && cy >= s.rect.y - 6 && cy <= s.rect.y + s.rect.h + 6)?.[0];
    const verdict: LineCheck["verdict"] = m.iou >= OK ? "ok" : m.ink === 0 ? "missing" : (m.ink > 1.3 || m.ink < 0.75) && Math.abs(m.wr - 1) < 0.1 ? "weight" : Math.abs(m.wr - 1) > 0.07 || Math.abs(m.hr - 1) > 0.09 ? "size" : "position";
    out.push({ archetype: id, text: l.text.slice(0, 40), slot, iou: Math.round(m.iou * 100) / 100, ink: Math.round(m.ink * 100) / 100, wr: Math.round(m.wr * 100) / 100, hr: Math.round(m.hr * 100) / 100, refW: Math.round(l.w), n: l.text.trim().length, verdict });
  }
  return out;
}

const slotScore = (checks: LineCheck[], arch: string, slot: string) => { const v = checks.filter((c) => c.archetype === arch && c.slot === slot).map((c) => c.iou); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const styleOf = (html: string, slot: string) => new RegExp(`data-slot=["']${slot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*?style="([^"]*)"`).exec(html)?.[1] ?? "";
const prop = (style: string, name: string) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(style)?.[1]?.trim();

export async function selfCheck(opts: { spec: StyleSpec; kit: KitOutput; rendered: Rendered; geoFor: (a: { id: string }) => PageGeometry | undefined; rerender: (k: KitOutput) => Promise<Rendered>; skip?: Set<string> }): Promise<{ kit: KitOutput; rendered: Rendered; checks: LineCheck[]; fixes: string[]; unresolved: LineCheck[]; score: number }> {
  const { spec, geoFor, rerender } = opts, skip = opts.skip ?? new Set<string>(); let kit = opts.kit, rendered = opts.rendered;
  const run = async (r: Rendered) => (await Promise.all(kit.archetypes.map(async (a) => { const g = geoFor(a); const x = r[a.id]; return g && x ? checkArchetype(a.id, g, x) : []; }))).flat();
  let checks = await run(rendered); const fixes: string[] = [];
  // repair: candidate edits per failing slot, tried together, kept per slot only when that slot's own match improves
  type Edit = { arch: string; slot: string; label: string; style: Record<string, string>; data?: Record<string, string | number> };
  const edits = (variant: number): Edit[] => {
    const out: Edit[] = [];
    for (const a of kit.archetypes) {
      if (skip.has(a.id)) continue;
      for (const slot of new Set(checks.filter((c) => c.archetype === a.id && c.slot && c.verdict !== "ok" && c.verdict !== "missing").map((c) => c.slot!))) {
        const mine = checks.filter((c) => c.archetype === a.id && c.slot === slot && c.verdict !== "ok"), style = styleOf(a.html, slot);
        const role = /var\(--font-([a-z0-9-]+)\)/i.exec(prop(style, "font-family") ?? "")?.[1], font = spec.fonts.find((f) => f.role.toLowerCase().replace(/[^a-z0-9]+/g, "-") === role);
        const cur = Number(prop(style, "font-weight") ?? 400) || 400, ws = (font?.weights ?? []).filter((w) => w !== cur).sort((x, y) => Math.abs(x - cur) - Math.abs(y - cur));
        const dom = med(mine.map((c) => c.ink)), sz = Number(/font-size:\s*([\d.]+)px/.exec(style)?.[1]);
        if (variant === 0 && ws.length && mine.some((c) => c.verdict === "weight") && ((dom > 1 && ws[0] < cur) || (dom < 1 && ws[0] > cur) || ws.length === 1)) out.push({ arch: a.id, slot, label: `weight ${cur}→${ws[0]}`, style: { "font-weight": String(ws[0]) } });
        else if (variant === 0 && ws.length > 1 && mine.some((c) => c.verdict === "weight")) out.push({ arch: a.id, slot, label: `weight ${cur}→${ws[1]}`, style: { "font-weight": String(ws[1]) } });
        if (variant === 1 && sz && mine.some((c) => c.verdict === "size") && Math.abs(med(mine.map((c) => c.hr)) - 1) > 0.07) { const k = med(mine.map((c) => (c.wr + c.hr) / 2)); if (Math.abs(k - 1) > 0.05 && Math.abs(k - 1) < 0.4) { const n = Math.round(sz / k); out.push({ arch: a.id, slot, label: `size ${sz}→${n}px`, style: { "font-size": `${n}px` }, data: { "data-max-size": n, "data-min-size": Math.max(10, Math.round(n * 0.6)) } }); } }
      }
    }
    return out;
  };
  const trackEdits = (): Edit[] => {
    const out: Edit[] = [];
    for (const a of kit.archetypes) {
      if (skip.has(a.id)) continue;
      for (const slot of new Set(checks.filter((c) => c.archetype === a.id && c.slot && c.verdict !== "ok" && c.verdict !== "missing").map((c) => c.slot!))) {
        const mine = checks.filter((c) => c.archetype === a.id && c.slot === slot && c.verdict !== "ok" && c.n > 6), style = styleOf(a.html, slot);
        if (!mine.length || /letter-spacing:\s*\.14em/.test(style)) continue;
        const wr = med(mine.map((c) => c.wr)), hr = med(mine.map((c) => c.hr)); if (Math.abs(wr - 1) < 0.03 || Math.abs(wr - 1) > 0.2 || Math.abs(hr - 1) > 0.1) continue; // width off, height fine: spacing, not size
        const per = med(mine.map((c) => (c.refW * (1 - c.wr)) / Math.max(1, c.n - 1))), cur = parseFloat(prop(style, "letter-spacing") ?? "0") || 0, next = Math.round((cur + per) * 100) / 100;
        out.push({ arch: a.id, slot, label: `letter-spacing ${cur}→${next}px`, style: { "letter-spacing": `${next}px` } });
      }
    }
    return out;
  };
  for (const variant of [0, 2]) { // weight, then letter-spacing. Sizes are exact PDF measurements: never changed here
    if (!checks.some((c) => c.verdict !== "ok" && c.verdict !== "missing")) break;
    const cand = variant === 2 ? trackEdits() : edits(variant); if (!cand.length) continue;
    const trial: KitOutput = JSON.parse(JSON.stringify(kit));
    for (const e of cand) { const a = trial.archetypes.find((x) => x.id === e.arch)!; a.html = editSlot(a.html, e.slot, { style: e.style, data: e.data }); }
    const tr = await rerender(trial), tc = await run(tr);
    const keep = cand.filter((e) => { const b = slotScore(checks, e.arch, e.slot), n = slotScore(tc, e.arch, e.slot); return b !== null && n !== null && n > b + 0.08; });
    if (!keep.length) continue;
    const next: KitOutput = JSON.parse(JSON.stringify(kit));
    for (const e of keep) { const a = next.archetypes.find((x) => x.id === e.arch)!; a.html = editSlot(a.html, e.slot, { style: e.style, data: e.data }); fixes.push(`${e.arch}/${e.slot}: ${e.label}`); }
    const nr = await rerender(next), nc = await run(nr);
    const before = checks.reduce((t, c) => t + c.iou, 0), after = nc.reduce((t, c) => t + c.iou, 0);
    if (after >= before) { kit = next; rendered = nr; checks = nc; } else fixes.length -= keep.length;
  }
  const unresolved = checks.filter((c) => c.verdict !== "ok");
  const score = checks.length ? checks.filter((c) => c.verdict === "ok").length / checks.length : 1;
  return { kit, rendered, checks, fixes, unresolved, score };
}
