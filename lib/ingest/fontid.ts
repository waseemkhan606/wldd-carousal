// Identify each text line's font and weight BY PIXEL COMPARISON: every candidate (the brand's fonts x their weights) is drawn in
// the browser at the measured size and compared with the PDF's own pixels for that line (ink-mask IoU). It does not depend on what
// the PDF reader reports (older poppler names no Type 3 font; variable-font names carry no real weight), and it sees weight
// directly. Lines of one text block share a font, so they vote together, longer lines counting more.
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { StyleSpec } from "./spec";
import type { PageGeometry } from "./geometry";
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
