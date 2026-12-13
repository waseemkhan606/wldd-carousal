// Identify each text line's font and weight BY PIXEL COMPARISON: every candidate (the brand's fonts x their weights) is drawn in
// the browser at the measured size and compared with the PDF's own pixels for that line (ink-mask IoU). It does not depend on what
// the PDF reader reports (older poppler names no Type 3 font; variable-font names carry no real weight), and it sees weight
// directly. Lines of one text block share a font, so they vote together, longer lines counting more.
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { StyleSpec } from "./spec";
import type { PageGeometry } from "./geometry";
import { tiltFragments } from "./skeleton";
import { renderTextBitmaps } from "../render/renderer";
import { regionMask, canvasMask, compareMasks } from "./inkmatch";

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const known = (name: string | undefined, spec: StyleSpec) => !!name && spec.fonts.some((f) => [f.family, f.google_fonts_family ?? ""].some((n) => n && (squash(n) === squash(name) || squash(n).includes(squash(name)) || squash(name).includes(squash(n)))));
type Line = PageGeometry["lines"][number];

/** Fills `font` / `weight` on lines whose font the PDF reader could not name. Returns how many lines were identified. */
export async function identifyFonts(geos: PageGeometry[], spec: StyleSpec, lookbookDir: string): Promise<{ identified: number; unsure: number }> {
  const css = await fs.readFile(path.join(lookbookDir, "fonts", "fonts.css"), "utf8").catch(() => "");
  if (!css) return { identified: 0, unsure: 0 };
  const probe = path.join(lookbookDir, "_fontprobe.html");
  await fs.writeFile(probe, `<!doctype html><meta charset="utf-8"><style>${css.replace(/\.\.\/fonts\//g, "fonts/")}</style><body></body>`);
  try {
    const cands = spec.fonts.flatMap((f) => (f.weights.length ? f.weights : [400]).map((w) => ({ f, w, family: f.google_fonts_family ?? f.family })));
    const todo: { line: Line; g: PageGeometry }[] = [];
    for (const g of geos) for (const l of g.lines) if (l.text.trim().length >= 3 && !l.tracked && !l.rotationDeg && l.estFontPx >= 8 && !known(l.font, spec)) todo.push({ line: l, g });
    if (!todo.length || !cands.length) return { identified: 0, unsure: 0 };
    const rawOf = new Map<PageGeometry, { data: Buffer; W: number; H: number }>();
    for (const g of geos) { const r = await sharp(g.referencePng).removeAlpha().raw().toBuffer({ resolveWithObject: true }); rawOf.set(g, { data: r.data, W: r.info.width, H: r.info.height }); }
    const items = todo.flatMap(({ line }) => cands.map((c) => ({ text: line.text.replace(/\s+/g, " ").trim(), family: c.family, weight: c.w, size: line.estFontPx, w: line.w + 16, h: line.h + 16, fit: line.w })));
    const bmp = await renderTextBitmaps(probe, items);
    // score[i][j]: IoU of the PDF's pixels for line i with candidate j drawn at the measured size
    const score = todo.map(({ line, g }, i) => { const r = rawOf.get(g)!, ref = regionMask(r.data, r.W, r.H, line); return cands.map((_, j) => { const b = bmp[i * cands.length + j]; const m = compareMasks(ref, canvasMask(b.rgba, b.cw, b.ch)), r = m.ink > 0 ? Math.min(m.ink, 1 / m.ink) : 0; return m.iou * r * r; /* a heavier face overlaps more, so IoU alone favours bold: the amount of ink must match too */ });
    const lsOf = (i: number, j: number) => bmp[i * cands.length + j].ls; });
    const lsOf = (i: number, j: number) => bmp[i * cands.length + j].ls;
    const groups: number[][] = []; // lines of one text block: same size and ink, stacked
    todo.forEach(({ line }, i) => {
      const g = groups.find((grp) => grp.some((k) => { const o = todo[k].line; return todo[k].g === todo[i].g && Math.abs(o.estFontPx - line.estFontPx) <= Math.max(2, 0.04 * line.estFontPx) && Math.abs(o.x - line.x) < 24 && Math.abs(o.y - line.y) < 2.4 * Math.max(o.h, line.h) * (grp.length + 1); }));
      if (g) g.push(i); else groups.push([i]);
    });
    let identified = 0, unsure = 0;
    for (const grp of groups) {
      const tot = grp.reduce((t, i) => t + Math.max(1, todo[i].line.text.length), 0);
      const ranked = cands.map((c, j) => ({ c, s: grp.reduce((t, i) => t + Math.max(1, todo[i].line.text.length) * score[i][j], 0) / tot })).sort((a, b) => b.s - a.s);
      const [best, next] = ranked;
      if (best.s >= 0.3 && (!next || best.s - next.s >= 0.03 || next.c.f === best.c.f)) { const j = cands.indexOf(best.c); for (const i of grp) { todo[i].line.font = best.c.f.family; todo[i].line.weight = best.c.w; todo[i].line.lsPx = Math.round(lsOf(i, j) * 100) / 100; identified++; } } else unsure += grp.length;
    }
    return { identified, unsure };
  } finally { await fs.rm(probe, { force: true }); }
}

/**
 * Letter-spacing of every line whose font is known: the PDF line's real width against the same text set in the brand font at the
 * measured size and weight (drawn in the browser). Designs set tracking all the time (0.02em on a body, 0.1em on a headline); without
 * it a template's text is narrower than the look book's and wraps in other places. Lines that already carry a measured spacing are left.
 */
export async function measureTracking(geos: PageGeometry[], spec: StyleSpec, lookbookDir: string): Promise<number> {
  const css = await fs.readFile(path.join(lookbookDir, "fonts", "fonts.css"), "utf8").catch(() => "");
  if (!css) return 0;
  const tilted = new Set<Line>(); for (const g of geos) for (const l of tiltFragments(g)) tilted.add(l);
  await calibrateSizes(geos, spec, lookbookDir, css, tilted).catch(() => {});
  const fontOf = (name?: string) => spec.fonts.find((f) => !!name && [f.family, f.google_fonts_family ?? ""].some((n) => n && (squash(n) === squash(name) || squash(n).includes(squash(name)) || squash(name).includes(squash(n)))));
  const todo: { line: Line; family: string; weight: number }[] = [];
  for (const g of geos) for (const l of g.lines) {
    if (tilted.has(l) || l.lsPx !== undefined || l.tracked || l.rotationDeg || l.text.trim().length < 3 || l.estFontPx < 8) continue;
    const f = fontOf(l.font); if (!f) continue;
    const ws = f.weights.length ? f.weights : [400], weight = l.weight && ws.includes(l.weight) ? l.weight : ws.includes(400) ? 400 : ws[0];
    todo.push({ line: l, family: f.google_fonts_family ?? f.family, weight });
  }
  if (!todo.length) return 0;
  const probe = path.join(lookbookDir, "_trackprobe.html");
  await fs.writeFile(probe, `<!doctype html><meta charset="utf-8"><style>${css.replace(/\.\.\/fonts\//g, "fonts/")}</style><body></body>`);
  try {
    const bmp = await renderTextBitmaps(probe, todo.map(({ line, family, weight }) => ({ text: line.text.replace(/\s+/g, " ").trim(), family, weight, size: line.estFontPx, w: line.w + 16, h: line.h + 16, fit: line.w })));
    let n = 0;
    todo.forEach(({ line }, i) => { const ls = bmp[i]?.ls; if (typeof ls === "number" && Math.abs(ls) > 0.012 * line.estFontPx && Math.abs(ls) < 0.2 * line.estFontPx) { line.lsPx = Math.round(ls * 100) / 100; n++; } });
    return n;
  } finally { await fs.rm(probe, { force: true }); }
}

/**
 * Font size from the PDF's own glyph outlines: the drawn vertical extent of a line's glyphs against the extent of the same text set in
 * the brand font at the reported size. The PDF reader's size is wrong where a font matrix scales the text or runs are stacked.
 * Only a clear difference (>6%) changes a size.
 */
async function calibrateSizes(geos: PageGeometry[], spec: StyleSpec, lookbookDir: string, css: string, tilted: Set<Line>): Promise<void> {
  const fontOf = (name?: string) => spec.fonts.find((f) => !!name && [f.family, f.google_fonts_family ?? ""].some((n) => n && (squash(n) === squash(name) || squash(n).includes(squash(name)) || squash(name).includes(squash(n)))));
  const todo: { line: Line; family: string; weight: number }[] = [];
  for (const g of geos) for (const l of g.lines) {
    if ((!l.glyphH && !l.glyphY) || l.estFontPx < 12 || (tilted.has(l) ? l.text.trim().length !== 1 : l.text.trim().length < 2)) continue; // letters of a tilted run are measured one glyph at a time
    const f = fontOf(l.font); if (!f) continue;
    const ws = f.weights.length ? f.weights : [400];
    todo.push({ line: l, family: f.google_fonts_family ?? f.family, weight: l.weight && ws.includes(l.weight) ? l.weight : ws.includes(400) ? 400 : ws[0] });
  }
  if (!todo.length) return;
  const groups = new Map<Line, number>();
  const probe = path.join(lookbookDir, "_sizeprobe.html");
  await fs.writeFile(probe, `<!doctype html><meta charset="utf-8"><style>${css.replace(/\.\.\/fonts\//g, "fonts/")}</style><body></body>`);
  try {
    const bmp = await renderTextBitmaps(probe, todo.map(({ line, family, weight }) => ({ text: line.text.replace(/\s+/g, " ").trim(), family, weight, size: line.estFontPx, w: Math.ceil(line.estFontPx * line.text.length * 1.4) + 40, h: Math.ceil(line.estFontPx * 2) })));
    todo.forEach(({ line }, i) => {
      const b = bmp[i]; if (!b) return;
      if (b.fm && line.glyphY) line.fm = b.fm;
      let top = -1, bot = -1;
      for (let y = 0; y < b.ch; y++) { let hit = false; for (let x = 0; x < b.cw; x++) if (b.rgba[(y * b.cw + x) * 4] < 128) { hit = true; break; } if (hit) { if (top < 0) top = y; bot = y; } }
      if (top < 0) return;
      if (!line.glyphH) return;
      const ratio = line.glyphH / (bot - top + 1);
      if (ratio > 0.5 && ratio < 1.6 && Math.abs(ratio - 1) > 0.06) { if (tilted.has(line)) groups.set(line, ratio); else line.estFontPx = Math.round(line.estFontPx * ratio); }
    });
    // a tilted run is one piece of text: its letters share the median ratio of the single glyphs measured
    for (const g of geos) {
      const frags = [...tilted].filter((l) => g.lines.includes(l)), by = new Map<string, Line[]>();
      for (const l of frags) { const k = `${l.font}|${Math.round(l.estFontPx / 3)}`; by.set(k, [...(by.get(k) ?? []), l]); }
      for (const grp of by.values()) { const rs = grp.map((l) => groups.get(l)).filter((v): v is number => typeof v === "number").sort((a, b) => a - b); if (rs.length < 3) continue; const m = rs[Math.floor(rs.length / 2)]; for (const l of grp) l.estFontPx = Math.round(l.estFontPx * m); }
    }
  } finally { await fs.rm(probe, { force: true }); }
}
