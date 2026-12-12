// Identify each text line's font and weight BY MEASUREMENT: the line's real width in the PDF is compared with the width the same
// text takes in each of the brand's fonts at the measured size. This does not depend on what the PDF reader reports, and
// readers differ (older poppler gives no name for Type 3 fonts, which is what the production server has).
import fs from "node:fs/promises";
import path from "node:path";
import type { StyleSpec } from "./spec";
import type { PageGeometry } from "./geometry";
import sharp from "sharp";
import { measureTextProfiles } from "../render/renderer";

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const known = (name: string | undefined, spec: StyleSpec) => !!name && spec.fonts.some((f) => [f.family, f.google_fonts_family ?? ""].some((n) => n && (squash(n) === squash(name) || squash(n).includes(squash(name)) || squash(name).includes(squash(n)))));

/** Fills `font` / `weight` on lines whose font the PDF reader could not name. Returns how many lines were identified. */
export async function identifyFonts(geos: PageGeometry[], spec: StyleSpec, lookbookDir: string): Promise<{ identified: number; unsure: number }> {
  const css = await fs.readFile(path.join(lookbookDir, "fonts", "fonts.css"), "utf8").catch(() => "");
  if (!css) return { identified: 0, unsure: 0 };
  const probe = path.join(lookbookDir, "_fontprobe.html");
  await fs.writeFile(probe, `<!doctype html><meta charset="utf-8"><style>${css.replace(/\.\.\/fonts\//g, "fonts/")}</style><body></body>`);
  try {
    const mono = (f: StyleSpec["fonts"][number]) => /mono|code|tag|label|math/i.test([f.role, ...(f.roles ?? [])].join(" "));
    const cands = spec.fonts.flatMap((f) => (f.weights.length ? f.weights : [400]).map((w) => ({ f, w, family: f.google_fonts_family ?? f.family })));
    const todo: { line: PageGeometry["lines"][number] }[] = [];
    for (const g of geos) for (const l of g.lines) if (l.text.trim().length >= 4 && !l.tracked && !l.rotationDeg && l.estFontPx >= 8 && !known(l.font, spec)) todo.push({ line: l });
    if (!todo.length || !cands.length) return { identified: 0, unsure: 0 };
    // reference ink coverage of every line: share of pixels clearly different from the box's own background
    const refInk = new Map<PageGeometry["lines"][number], number>();
    for (const g of geos) {
      const raw = await sharp(g.referencePng).removeAlpha().raw().toBuffer({ resolveWithObject: true }), W = raw.info.width, H = raw.info.height, D = raw.data;
      for (const { line: l } of todo) {
        if (!g.lines.includes(l)) continue;
        const x0 = Math.max(0, Math.floor(l.x)), x1 = Math.min(W - 1, Math.ceil(l.x + l.w)), y0 = Math.max(0, Math.floor(l.y)), y1 = Math.min(H - 1, Math.ceil(l.y + l.h));
        const bg = (() => { const o = (y0 * W + x0) * 3; return [D[o], D[o + 1], D[o + 2]]; })(); let n = 0, tot = 0;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const o = (y * W + x) * 3; tot++; if (Math.abs(D[o] - bg[0]) + Math.abs(D[o + 1] - bg[1]) + Math.abs(D[o + 2] - bg[2]) > 150) n++; }
        refInk.set(l, tot ? n / tot : 0);
      }
    }
    const items = todo.flatMap(({ line }) => cands.map((c) => ({ text: line.text.replace(/\s+/g, " ").trim(), family: c.family, weight: c.w, size: line.estFontPx, w: line.w, h: line.h })));
    const prof = await measureTextProfiles(probe, items);
    let identified = 0, unsure = 0;
    // lines of one text block (same size and ink, stacked within about two line heights) are one font: they vote together, longer lines counting more
    const groups: number[][] = [];
    todo.forEach(({ line }, i) => {
      const g = groups.find((grp) => grp.some((k) => { const o = todo[k].line; return o.estFontPx === line.estFontPx && o.color === line.color && Math.abs(o.x - line.x) < 24 && Math.abs(o.y - line.y) < 2.4 * Math.max(o.h, line.h) * (grp.length + 1); }));
      if (g) g.push(i); else groups.push([i]);
    });
    for (const grp of groups) {
      const prose = grp.some((i) => todo[i].line.text.trim().split(/\s+/).length >= 5);
      const sum = cands.map((c, j) => { let e = 0, ew = 0, n = 0; for (const i of grp) { const line = todo[i].line, p = prof[i * cands.length + j], ri = refInk.get(line) ?? 0, len = Math.max(1, line.text.length); const w = Math.abs(p.width - line.w) / Math.max(1, line.w); e += len * (w + 0.5 * (ri > 0.005 ? Math.abs(p.ink - ri) / ri : 0)); ew += len * w; n += len; } return { c, e: e / n + (prose && mono(c.f) ? 1 : 0), ew: ew / n }; }).sort((a, b) => a.e - b.e);
      const [best, next] = sum;
      if (best.ew < 0.08 && (!next || next.e - best.e > 0.05 || next.c.f === best.c.f)) for (const i of grp) { todo[i].line.font = best.c.f.family; todo[i].line.weight = best.c.w; identified++; } else unsure += grp.length;
    }
    return { identified, unsure };
  } finally { await fs.rm(probe, { force: true }); }
}
