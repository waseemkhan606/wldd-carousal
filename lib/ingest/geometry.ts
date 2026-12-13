// Exact geometry of a sample post, measured from the PDF itself (no LLM). Coordinates are in 1080x1350 slide pixels.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { PdfInfo } from "./pdf";
import { normaliseFontName } from "./fonts";
import { svgShapes, type SvgGlyph } from "./svgshapes";

const run = promisify(execFile);
const MAX = 128 * 1024 * 1024;

export type Box = { x: number; y: number; w: number; h: number };
export type GWord = Box & { text: string; echoes?: { dx: number; dy: number }[]; ord?: number }; // ord: position in the content stream (later is drawn on top)
export type GLine = Box & { text: string; color: string; align: "left" | "center" | "right" | "single"; estFontPx: number; layers?: string[]; glyphH?: number; inkY?: [number, number]; glyphY?: [number, number]; fm?: { fa: number; fd: number; aa: number; ad: number }; fx?: { color: string; dx: number; dy: number }[]; font?: string; weight?: number; tracked?: boolean; rotationDeg?: number; lsPx?: number };
export type GShape = Box & { fill?: string; stroke?: string; rotationDeg?: number };
export type PageGeometry = {
  page: number; scale: number; offsetY: number; offsetMethod: "svg-fill" | "full-page" | "unknown";
  words: GWord[]; lines: GLine[]; shapes: GShape[]; referencePng: Buffer; // referencePng: exact 1080x1350 crop of the slide
  frame?: Frame;
  textlessPng?: Buffer; // the same 1080x1350 crop drawn from the PDF's own vector data with every glyph left out: the artwork exactly as it is under the text
};

const num = (s: string) => Number(s);
const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
const pct = (s: string) => Math.round((parseFloat(s) / 100) * 255);
const fillHex = (a: string | undefined) => {
  const m = a && /rgb\(\s*([\d.]+)%,\s*([\d.]+)%,\s*([\d.]+)%\)/.exec(a);
  return m ? hex(pct(m[1]), pct(m[2]), pct(m[3])) : undefined;
};

function pathBox(d: string): { x0: number; y0: number; x1: number; y1: number; pts: [number, number][] } | null {
  const n = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
  if (!pts.length) return null;
  return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])), pts };
}

async function tmp(): Promise<string> { return fs.mkdtemp(path.join(os.tmpdir(), "geo-")); }

/** A slide on a look book page, in PDF points. h = w * 1.25 (the 4:5 canvas); `bg` is its background fill. */
export type Frame = { x: number; y: number; w: number; bg?: string };

type RawShape = GShape & { pts: [number, number][] };
async function pageSvgShapes(pdf: string, page: number, dir: string, glyphs?: SvgGlyph[]): Promise<RawShape[]> {
  const svgFile = path.join(dir, "p.svg");
  await run("pdftocairo", ["-svg", "-f", String(page), "-l", String(page), pdf, svgFile], { maxBuffer: MAX });
  const svg = await fs.readFile(svgFile, "utf8");
  const out: RawShape[] = [];
  // 1) flat reading: every path at its own coordinates (shapes drawn straight on the page, whatever poppler version wrote them)
  for (const m of svg.matchAll(/<path\b([^>]*?)\sd="([^"]+)"([^>]*)>/g)) {
    const attrs = m[1] + " " + m[3];
    // poppler 22 writes paint in a style="fill:rgb(..);" string, poppler 24+ in fill="rgb(..)" attributes: accept both
    const paint = (name: string) => /* attribute form */ new RegExp(`\\s${name}="([^"]+)"`).exec(attrs)?.[1] ?? /* style form */ new RegExp(`(?:^|[;\\s"])${name}:\\s*([^;"]+)`).exec(attrs)?.[1];
    const fill = fillHex(paint("fill")); const stroke = fillHex(paint("stroke"));
    const b = pathBox(m[2]); if (!b) continue;
    out.push({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, fill, stroke, pts: b.pts });
  }
  // 2) structural reading: slides placed through <use>/<g transform> (strips, form XObjects) sit at local coordinates in the flat
  //    reading; add them at their real page position. Duplicates of the same box are dropped.
  try {
    const structural = svgShapes(svg, glyphs), at = (o: { x: number; y: number }) => `${Math.round(o.x)},${Math.round(o.y)}`;
    // a slide drawn through <use> also appears at local (0,0) in the flat reading: same size, different place: that twin is not real
    const placed = new Map(structural.map((q) => [`${Math.round(q.w)}x${Math.round(q.h)}`, at(q)]));
    for (let i = out.length - 1; i >= 0; i--) { const o = out[i], pl = placed.get(`${Math.round(o.w)}x${Math.round(o.h)}`); if (pl && pl !== at(o) && o.w > 100 && o.h > 100 && !structural.some((q) => at(q) === at(o) && Math.round(q.w) === Math.round(o.w))) out.splice(i, 1); }
    const seen = new Set(out.map((o) => `${Math.round(o.x)},${Math.round(o.y)},${Math.round(o.w)},${Math.round(o.h)}`));
    for (const s of structural) { const k = `${Math.round(s.x)},${Math.round(s.y)},${Math.round(s.w)},${Math.round(s.h)}`; if (seen.has(k)) continue; seen.add(k); out.push({ x: s.x, y: s.y, w: s.w, h: s.h, fill: s.fill, stroke: s.stroke, pts: s.pts }); }
  } catch { /* structural reading is an addition: never fatal */ }
  return out;
}

/**
 * Where the 4:5 slides sit on a look book page. Slides show up as background fills of roughly 4:5 (slightly taller is
 * tolerated: caption margins), possibly several per page (a carousel strip). Full-page 4:5 pages count as one frame.
 */
export async function findFrames(pdf: string, page: number, info: PdfInfo): Promise<Frame[]> {
  const dir = await tmp();
  try {
    const shapes = await pageSvgShapes(pdf, page, dir), pageIsSlide = Math.abs(info.heightPt - info.widthPt * 1.25) < 3;
    const cand = shapes.filter((s) => s.fill && s.w >= Math.max(100, info.widthPt * 0.12) && s.w / s.h >= 0.7 && s.w / s.h <= 0.84 && s.x >= -2 && s.y >= -2)
      // the page's own background rectangle is not a slide unless the page itself is a 4:5 slide (the reader's version decides whether it is reported at all)
      .filter((s) => pageIsSlide || !(s.w >= 0.97 * info.widthPt && s.h >= 0.97 * info.heightPt))
      .sort((a, b) => b.w * b.h - a.w * a.h);
    const frames: Frame[] = [];
    for (const c of cand) {
      if (frames.some((f) => { const ix = Math.min(f.x + f.w, c.x + c.w) - Math.max(f.x, c.x), iy = Math.min(f.y + f.w * 1.25, c.y + c.h) - Math.max(f.y, c.y); return ix > 0 && iy > 0 && ix * iy > 0.5 * Math.min(f.w * f.w * 1.25, c.w * c.h); })) continue;
      frames.push({ x: Math.max(0, c.x), y: Math.max(0, c.y), w: c.w, bg: c.fill });
    }
    if (!frames.length && Math.abs(info.heightPt - info.widthPt * 1.25) < 3) frames.push({ x: 0, y: 0, w: info.widthPt });
    return frames.sort((a, b) => a.y - b.y || a.x - b.x);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

const rgbOf = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Assign one frame per archetype sharing a page: background colour first, then role (cover first, closer last). */
export function pickFrames(frames: Frame[], archs: { id: string; purpose: string; bg?: string }[]): Map<string, Frame> {
  const out = new Map<string, Frame>(), used = new Set<Frame>();
  const dist = (a?: string, b?: string) => (a && b ? rgbOf(a).reduce((s, v, i) => s + Math.abs(v - rgbOf(b)[i]), 0) : 999);
  for (const a of archs) {
    const free = frames.filter((f) => !used.has(f));
    if (!free.length) break;
    const near = free.filter((f) => dist(f.bg, a.bg) < 45);
    const pool = near.length ? near : free;
    const pick = /clos|cta|outro|last|end/i.test(a.purpose + a.id) ? pool[pool.length - 1] : pool[0];
    out.set(a.id, pick); used.add(pick);
  }
  return out;
}

/**
 * Outlined / shadowed / extruded type is drawn as several copies of the same text (outline, offset shadow, fill), so the PDF's text
 * layer holds every word two or three times, often split into different lines per copy ("3 3 DIL."). Copies of one word whose boxes
 * nearly coincide (offset under ~0.25 of the line height) are one word: keep the copy the PDF draws last (the top layer, the one
 * that carries the visible colour) and rebuild the lines from what remains.
 */
export function collapseEchoes(words: GWord[], linesRaw: { box: Box; words: GWord[] }[]) {
  const drop = new Set<GWord>();
  for (let i = 0; i < words.length; i++) {
    if (drop.has(words[i])) continue;
    for (let j = i + 1; j < words.length; j++) {
      if (drop.has(words[j]) || words[i].text !== words[j].text) continue;
      const a = words[i], b = words[j], h = Math.max(a.h, b.h), dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
      if (dx <= 0.25 * h && dy <= 0.25 * h && Math.abs(a.w - b.w) <= 0.25 * h && Math.abs(a.h - b.h) <= 0.25 * h) {
        // the later copy sits on top; remember where the copies underneath sit relative to it (bottom layer first): that is the shadow / outline
        // (the reader's layout order is not the drawing order in every version: when the content-stream order is known, use it)
        const keepA = a.ord !== undefined && b.ord !== undefined && a.ord > b.ord, top = keepA ? a : b, under = keepA ? b : a;
        const rel = { dx: under.x - top.x, dy: under.y - top.y };
        top.echoes = [...(under.echoes ?? []).map((e) => ({ dx: e.dx + rel.dx, dy: e.dy + rel.dy })), rel, ...(top.echoes ?? [])];
        drop.add(under); if (keepA) continue; break;
      }
    }
  }
  if (!drop.size) return;
  const keep = words.filter((w) => !drop.has(w)); words.length = 0; words.push(...keep);
  // Words that had copies were taken from whichever copy was drawn last, and each copy splits the text into lines its own way
  // ("BIJLI SOORAJ" in one copy, "BIJLI" / "SOORAJ" in the next): rebuild their lines by row and gap. Other words keep their lines.
  const echoed = new Set(words.filter((w) => w.echoes));
  const boxOf = (ws: GWord[]): Box => { const x0 = Math.min(...ws.map((w) => w.x)), y0 = Math.min(...ws.map((w) => w.y)), x1 = Math.max(...ws.map((w) => w.x + w.w)), y1 = Math.max(...ws.map((w) => w.y + w.h)); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; };
  for (let k = linesRaw.length - 1; k >= 0; k--) {
    const l = linesRaw[k], rest = l.words.filter((w) => !drop.has(w) && !echoed.has(w));
    if (!rest.length) { linesRaw.splice(k, 1); continue; }
    if (rest.length !== l.words.length) { l.words = rest; l.box = boxOf(rest); }
  }
  const rows: GWord[][] = [];
  for (const w of [...echoed].sort((p, q) => p.y + p.h / 2 - (q.y + q.h / 2))) {
    const cy = w.y + w.h / 2;
    const row = rows.find((r) => { const rc = r.reduce((t, o) => t + o.y + o.h / 2, 0) / r.length, rh = Math.max(...r.map((o) => o.h), w.h); return Math.abs(rc - cy) <= 0.3 * rh && r.some((o) => Math.max(o.x - (w.x + w.w), w.x - (o.x + o.w)) <= 1.0 * Math.max(o.h, w.h)); });
    if (row) row.push(w); else rows.push([w]);
  }
  for (const r of rows) { r.sort((p, q) => p.x - q.x); linesRaw.push({ box: boxOf(r), words: r }); }
  linesRaw.sort((p, q) => p.box.y - q.box.y || p.box.x - q.box.x);
}

/** Patterned artwork (halftone dots, hatching) is hundreds of tiny shapes: keep the largest ones, in their painting order, never just the first. */
function biggest<T extends { w: number; h: number }>(shapes: T[], n: number): T[] {
  if (shapes.length <= n) return shapes;
  const keep = new Set([...shapes].sort((a, b) => b.w * b.h - a.w * a.h).slice(0, n));
  return shapes.filter((x) => keep.has(x));
}

/** The page's own drawing with all glyphs removed, cropped to the slide frame at 1080x1350. Text drawn as outlines (not glyphs) stays in it; the caller checks. */
async function renderTextless(svgFile: string, frame: Frame): Promise<Buffer> {
  let svg = (await fs.readFile(svgFile, "utf8")).replace(/<use\b[^>]*href="#glyph[^"]*"[^>]*\/>/g, "");
  // only the slide's own rectangle is drawn (a strip page is many slides wide): the root's viewBox becomes the frame, its size 1080x1350 px
  const root = /<svg\b[^>]*>/.exec(svg); if (!root) throw new Error("no svg root");
  const tag = root[0].replace(/\s(width|height|viewBox)="[^"]*"/g, "").replace("<svg", `<svg width="1080px" height="1350px" viewBox="${frame.x} ${frame.y} ${frame.w} ${frame.w * 1.25}"`);
  svg = svg.replace(root[0], tag);
  return sharp(Buffer.from(svg), { density: 72 }).resize(1080, 1350, { fit: "fill" }).removeAlpha().png().toBuffer();
}

export async function extractGeometry(pdf: string, page: number, info: PdfInfo, frame?: Frame): Promise<PageGeometry | null> {
  if (!frame) { const fr = await findFrames(pdf, page, info); if (!fr.length) return null; frame = fr[0]; }
  const scale = 1080 / frame.w;
  const offsetPt = frame.y, offsetX = frame.x, method: PageGeometry["offsetMethod"] = "svg-fill";
  const dir = await tmp();
  try {
    const glyphPts: SvgGlyph[] = [], shapesPt = await pageSvgShapes(pdf, page, dir, glyphPts);
    // 2) words/lines from pdftotext bbox layout
    const xml = (await run("pdftotext", ["-f", String(page), "-l", String(page), "-bbox-layout", pdf, "-"], { maxBuffer: MAX })).stdout;
    const toBox = (a: string): Box => { const g = (k: string) => num(new RegExp(`${k}="([^"]+)"`).exec(a)![1]); const x0 = g("xMin"), y0 = g("yMin"), x1 = g("xMax"), y1 = g("yMax"); return { x: (x0 - offsetX) * scale, y: (y0 - offsetPt) * scale, w: (x1 - x0) * scale, h: (y1 - y0) * scale }; };
    const inSlide = (b: Box) => b.y >= -4 && b.y + b.h <= 1354 && b.x >= -4 && b.x + b.w <= 1084;
    // the same words in content-stream order (what is drawn later is on top); layout words are matched to them by text and position
    const rawWords = [...(await run("pdftotext", ["-raw", "-f", String(page), "-l", String(page), "-bbox", pdf, "-"], { maxBuffer: MAX }).then((r) => r.stdout).catch(() => "")).matchAll(/<word ([^>]*)>([^<]*)<\/word>/g)].map((w, i) => ({ ...toBox(w[1]), text: decode(w[2]), i }));
    const words: GWord[] = [], linesRaw: { box: Box; words: GWord[] }[] = [];
    for (const lm of xml.matchAll(/<line ([^>]*)>([\s\S]*?)<\/line>/g)) {
      const lb = toBox(lm[1]); if (!inSlide(lb)) continue;
      const ws: GWord[] = [...lm[2].matchAll(/<word ([^>]*)>([^<]*)<\/word>/g)].map((w) => { const b = { ...toBox(w[1]), text: decode(w[2]) } as GWord; const m = rawWords.find((r) => r.text === b.text && Math.abs(r.x - b.x) < 0.5 && Math.abs(r.y - b.y) < 0.5 && Math.abs(r.w - b.w) < 0.5 && Math.abs(r.h - b.h) < 0.5); if (m) b.ord = m.i; return b; });
      if (!ws.length) continue;
      words.push(...ws); linesRaw.push({ box: lb, words: ws });
    }
    collapseEchoes(words, linesRaw);
    // 3) the exact reference crop, 1080 wide
    const dpi = (72 * 1080) / frame.w;
    const outBase = path.join(dir, "ref");
    await run("pdftoppm", ["-r", String(dpi), "-f", String(page), "-l", String(page), "-png", "-singlefile", "-x", String(Math.round(offsetX * (dpi / 72))), "-y", String(Math.round(offsetPt * (dpi / 72))), "-W", "1080", "-H", "1350", pdf, outBase], { maxBuffer: MAX });
    const refPng = await sharp(await fs.readFile(outBase + ".png")).resize(1080, 1350, { fit: "fill" }).png().toBuffer();
    // 4) ink colour + alignment per line
    const raw = await sharp(refPng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const lines: GLine[] = linesRaw.map(({ box, words: ws }) => ({ ...box, text: ws.map((w) => w.text).join(" "), color: inkColor(raw.data, raw.info.width, box), align: "single" as const, estFontPx: Math.round(box.h / 1.2) }));
    markAlignment(lines);
    // every colour a line is painted in (fill, outline, offset shadow): each text layer is its own set of glyphs with its own paint
    for (const l of lines) {
      const pad = Math.max(6, 0.12 * l.h);
      // paint order of the glyphs inside the line's own box: bottom layer first, the visible fill last
      const nch = l.text.replace(/\s/g, "").length, cnt = new Map<string, number>();
      const win = (q: { x: number; y: number; fill?: string }) => { const x = (q.x - offsetX) * scale, y = (q.y - offsetPt) * scale; return !!q.fill && x >= l.x - pad && x <= l.x + l.w + pad && y >= l.y + 0.5 * l.h && y <= l.y + 1.05 * l.h; }; // glyph origins sit on the baseline, ~0.75 of the line box down: a taller window catches the next row
      for (const q of glyphPts) if (win(q)) cnt.set(q.fill!, (cnt.get(q.fill!) ?? 0) + 1);
      // The visible fill is the last copy drawn; its glyph count is the line's glyph count. Every other copy (outline, shadow) has the same count,
      // or a multiple of it when two copies share a colour (a black outline AND a black shadow).
      const tol = Math.max(1, 0.4 * nch), lastAt = new Map<string, number>();
      glyphPts.forEach((q, i) => { if (win(q)) lastAt.set(q.fill!, i); });
      const top = [...cnt].filter(([, c]) => Math.abs(c - nch) <= tol).sort((p, q) => lastAt.get(q[0])! - lastAt.get(p[0])!)[0];
      delete l.layers;
      if (!top) continue;
      const T = top[1], topG = glyphPts.map((q, i) => ({ q, i })).filter(({ q }) => q.fill === top[0] && win(q));
      const px = (q: { x: number; y: number }) => ({ x: (q.x - offsetX) * scale, y: (q.y - offsetPt) * scale });
      const topPts = topG.map(({ q }) => px(q)).sort((p, q) => p.x - q.x), med = (v: number[]) => [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)];
      const found: { color: string; at: number; dx: number; dy: number }[] = [];
      for (const [color, c] of cnt) {
        if (color === top[0]) continue;
        const k = Math.round(c / T); if (k < 1 || k > 3 || Math.abs(c - k * T) > k) continue; // not a copy of this line's text: neighbouring text in the same band
        const gs = glyphPts.map((q, i) => ({ q, i })).filter(({ q }) => q.fill === color && win(q));
        for (let piece = 0; piece < k; piece++) {
          const part = gs.slice(Math.round((piece * gs.length) / k), Math.round(((piece + 1) * gs.length) / k)), pts = part.map(({ q }) => px(q)).sort((p, q) => p.x - q.x);
          if (pts.length !== topPts.length) continue;
          found.push({ color, at: part[0].i, dx: med(pts.map((g, j) => g.x - topPts[j].x)), dy: med(pts.map((g, j) => g.y - topPts[j].y)) });
        }
      }
      found.sort((p, q) => p.at - q.at);
      // the top copy's outline extent on the page: the exact size of what is drawn (the PDF reader's per-run sizes disagree for layered type)
      { const tops = topG.map(({ q }) => q.top).filter((v): v is number => typeof v === "number"), bots = topG.map(({ q }) => q.bottom).filter((v): v is number => typeof v === "number"); if (tops.length === topG.length && tops.length) l.glyphH = (Math.max(...bots) - Math.min(...tops)) * scale; }
      const under = found.filter((f) => f.at < topG[0].i); // copies drawn before the fill are underneath it
      // vertical extent of what is really drawn (top copy's outlines, plus the offsets of the copies under it): the line box of display type is far taller than its glyphs
      { const tops = topG.map(({ q }) => q.top).filter((v): v is number => typeof v === "number"), bots = topG.map(({ q }) => q.bottom).filter((v): v is number => typeof v === "number");
        if (tops.length === topG.length && tops.length) { const dys = under.map((f) => f.dy); l.glyphY = [(Math.min(...tops) - offsetPt) * scale, (Math.max(...bots) - offsetPt) * scale]; l.inkY = [(Math.min(...tops) - offsetPt) * scale + Math.min(0, ...dys), (Math.max(...bots) - offsetPt) * scale + Math.max(0, ...dys)]; } }
      if (!under.length) continue;
      l.color = top[0]; (l as GLine & { topFill?: string }).topFill = top[0]; l.layers = [...new Set([...under.map((f) => f.color), top[0]])];
      l.fx = under.map((f) => ({ color: f.color, dx: f.dx, dy: f.dy }));
    }
    await attachFonts(pdf, page, offsetPt, offsetX, scale, lines);
    for (const l of lines) { const t = (l as GLine & { topFill?: string }).topFill; if (t) l.color = t; } // the font reader reports a text run's first fill: for layered type that is the outline, not what shows
    // 5) vector shapes inside the slide that aren't the full background
    const shapes: GShape[] = shapesPt.map((s) => {
      const box = { x: (s.x - offsetX) * scale, y: (s.y - offsetPt) * scale, w: s.w * scale, h: s.h * scale };
      return { ...box, fill: s.fill, stroke: s.stroke, rotationDeg: rotation(s.pts) };
    }).filter((s) => s.w > 3 && s.h > 3 && s.y > -4 && s.y + s.h < 1354 && !(s.w > 1060 && s.h > 1300) && s.x > -4 && s.x + s.w < 1084 && (s.fill || s.stroke)); // x bounds: a strip page holds several slides, and shapes of the neighbours must not leak in
    await addPixelOutlines(lines, refPng).catch(() => {});
    const textlessPng = await renderTextless(path.join(dir, "p.svg"), frame).catch((e) => { if (process.env.PLATE_DEBUG) console.error("textless failed", e.message); return undefined; });
    return { page, scale, offsetY: offsetPt, offsetMethod: method, words, lines, shapes: biggest(shapes, 60), referencePng: refPng, frame, textlessPng };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'");

/** Slight tilt of a polygon from its first long edge; only reported when clearly non-axis-aligned. */
function rotation(pts: [number, number][]): number | undefined {
  if (pts.length < 4) return undefined;
  for (let i = 0; i + 1 < pts.length; i++) {
    const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
    if (Math.hypot(dx, dy) > 20) {
      let a = (Math.atan2(dy, dx) * 180) / Math.PI; a = ((a + 45) % 90 + 90) % 90 - 45;
      return Math.abs(a) > 0.7 ? Math.round(a * 10) / 10 : undefined;
    }
  }
}

/** Most frequent colour inside the box = background; most frequent far-from-background colour = ink. */
export function inkColor(data: Buffer, W: number, b: Box): string {
  const x0 = Math.max(0, Math.floor(b.x)), y0 = Math.max(0, Math.floor(b.y)), x1 = Math.min(W, Math.ceil(b.x + b.w)), y1 = Math.min(1350, Math.ceil(b.y + b.h));
  const q = (v: number) => v >> 3;
  const hist = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = (y * W + x) * 3, k = (q(data[o]) << 10) | (q(data[o + 1]) << 5) | q(data[o + 2]);
    const e = hist.get(k) ?? { n: 0, r: 0, g: 0, b: 0 }; e.n++; e.r += data[o]; e.g += data[o + 1]; e.b += data[o + 2]; hist.set(k, e);
  }
  const all = [...hist.values()].sort((a, b) => b.n - a.n);
  if (!all.length) return "#000000";
  const bg = all[0], dist = (e: typeof bg) => Math.abs(e.r / e.n - bg.r / bg.n) + Math.abs(e.g / e.n - bg.g / bg.n) + Math.abs(e.b / e.n - bg.b / bg.n);
  const ink = all.find((e) => dist(e) > 120) ?? all[0];
  return hex(ink.r / ink.n, ink.g / ink.n, ink.b / ink.n);
}

/** Alignment per line from its block neighbours (lines stacked within 2.5 line-heights share a block). */
function markAlignment(lines: GLine[]) {
  const sorted = [...lines].sort((a, b) => a.y - b.y);
  let block: GLine[] = [];
  const flush = () => {
    if (block.length >= 2) {
      const L = block.map((l) => l.x), C = block.map((l) => l.x + l.w / 2), R = block.map((l) => l.x + l.w);
      const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
      const best = ([["left", spread(L)], ["center", spread(C)], ["right", spread(R)]] as ["left" | "center" | "right", number][]).sort((a, b) => a[1] - b[1])[0];
      for (const l of block) l.align = best[1] < 12 ? best[0] : "left";
    } else if (block.length === 1) {
      const l = block[0], cx = l.x + l.w / 2;
      l.align = Math.abs(cx - 540) < 24 ? "center" : l.x + l.w > 1080 - 120 && l.x > 540 ? "right" : "left";
    }
    block = [];
  };
  for (const l of sorted) {
    const last = block[block.length - 1];
    if (last && l.y - (last.y + last.h) > Math.max(last.h, l.h) * 1.5) flush();
    block.push(l);
  }
  flush();
}

/** Compact, token-cheap description for prompts. */
export function describeGeometry(g: PageGeometry): string {
  const lines = g.lines.map((l) => `"${l.text}" x=${Math.round(l.x)} y=${Math.round(l.y)} w=${Math.round(l.w)} h=${Math.round(l.h)} ${l.font ? "font " + l.font + " " : "~font "}${l.estFontPx}px ${l.align} ink ${l.color}${l.tracked ? " letter-spaced" : ""}`);
  const shapes = g.shapes.map((s) => `${s.fill ? "fill " + s.fill : ""}${s.stroke ? " stroke " + s.stroke : ""} x=${Math.round(s.x)} y=${Math.round(s.y)} w=${Math.round(s.w)} h=${Math.round(s.h)}${s.rotationDeg ? " rot " + s.rotationDeg + "deg" : ""}`.trim());
  return `Slide coordinates are px in a 1080x1350 canvas (origin top-left), measured from the PDF vector data (exact).\nText lines:\n${lines.join("\n")}\nVector shapes (non-glyph):\n${shapes.join("\n")}`;
}


const normFam = (f: string) => f.replace(/^[A-Z]{6}\+/, "").replace(/-(Regular|Bold|Italic|Medium|Light|Black|SemiBold|\d+pt\w*)$/i, "");

/** Exact font family / size / ink from pdftohtml runs, matched to each line by centre containment. */
async function attachFonts(pdf: string, page: number, offsetPt: number, offsetX: number, scale: number, lines: GLine[]) {
  try {
    const xml = (await run("pdftohtml", ["-xml", "-stdout", "-zoom", "1", "-i", "-f", String(page), "-l", String(page), pdf], { maxBuffer: MAX })).stdout;
    const specs = new Map<string, { size: number; family: string; color: string }>();
    for (const m of xml.matchAll(/<fontspec id="(\d+)" size="(\d+)" family="([^"]*)" color="(#[0-9a-fA-F]{6})"/g)) specs.set(m[1], { size: Number(m[2]), family: m[3], color: m[4].toUpperCase() });
    const runs = [...xml.matchAll(/<text top="(-?\d+)" left="(-?\d+)" width="(\d+)" height="(\d+)" font="(\d+)">([\s\S]*?)<\/text>/g)].map((m) => {
      const f = specs.get(m[5]); return f && { x: (Number(m[2]) - offsetX) * scale, y: (Number(m[1]) - offsetPt) * scale, w: Number(m[3]) * scale, h: Number(m[4]) * scale, f, text: m[6].replace(/<[^>]+>/g, "") };
    }).filter(Boolean) as { x: number; y: number; w: number; h: number; f: { size: number; family: string; color: string }; text: string }[];
    for (const l of lines) {
      const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
      const hits = runs.filter((u) => cx >= u.x - 6 && cx <= u.x + u.w + 6 && cy >= u.y - 6 && cy <= u.y + u.h + 6).sort((a, b) => b.text.replace(/\s/g, "").length - a.text.replace(/\s/g, "").length);
      // a stacked line is several runs; some readers cannot name the font of one of them (a stroked Type 3 copy shows up as "Times"): take a named one
      const generic = (u: { f: { family: string } }) => /^(times|helvetica|arial|courier|serif|sans-serif|symbol|unknown)/i.test(u.f.family);
      const r = (hits[0] && generic(hits[0]) ? hits.find((u) => !generic(u) && u.text.replace(/\s/g, "").length >= 0.6 * hits[0].text.replace(/\s/g, "").length) : undefined) ?? hits[0]
        ?? runs.filter((u) => Math.abs(u.y - l.y) < l.h && u.x < l.x + l.w && u.x + u.w > l.x)[0];
      if (!r) continue;
      l.font = normFam(r.f.family); l.weight = normaliseFontName(r.f.family).weight ?? undefined; l.estFontPx = Math.round(r.f.size * scale); l.color = r.f.color;
      l.tracked = /^(\S ){3,}/.test(r.text.trim());
    }
  } catch { /* fonts are an enhancement; geometry stands without them */ }
}

/**
 * Display type is often outlined by a stroke the PDF carries as a path or a text render mode, not as another copy of the text.
 * Where a big layered line has a ring of the page's dark ink hugging its fill in the rendered slide, that ring is an outline: record it.
 */
async function addPixelOutlines(lines: GLine[], png: Buffer): Promise<void> {
  // display lines whose glyph outlines could not be read: the vertical extent of their fill colour in the rendered slide says where the ink is
  { const need = lines.filter((l) => l.layers?.length && l.estFontPx >= 100 && !l.glyphY && /^#[0-9a-f]{6}$/i.test(l.color));
    if (need.length) {
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true }); const W = info.width, H = info.height, ch = info.channels;
      for (const l of need) {
        const F = [1, 3, 5].map((i) => parseInt(l.color.slice(i, i + 2), 16)), x0 = Math.max(0, Math.floor(l.x)), x1 = Math.min(W - 1, Math.ceil(l.x + l.w)), thr = Math.max(4, 0.02 * l.w);
        let top = -1, bot = -1;
        for (let y = Math.max(0, Math.floor(l.y)); y <= Math.min(H - 1, Math.ceil(l.y + l.h)); y++) { let n = 0; for (let x = x0; x <= x1; x++) { const o = (y * W + x) * ch; if (Math.abs(data[o] - F[0]) + Math.abs(data[o + 1] - F[1]) + Math.abs(data[o + 2] - F[2]) < 40) n++; } if (n >= thr) { if (top < 0) top = y; if (bot < 0 || y - bot < 0.1 * l.estFontPx) bot = y; } else if (top >= 0 && y - bot >= 0.1 * l.estFontPx) break; } // stop at the first clear gap: the same colour lower down (a heart, a shape) is not this line
        if (top >= 0 && bot - top > 0.3 * l.estFontPx) l.glyphY = [top, bot + 1];
      }
    } }
  const cand = lines.filter((l) => l.fx?.length && l.estFontPx >= 100 && !l.fx.some((f) => Math.hypot(f.dx, f.dy) <= 0.02 * l.estFontPx));
  if (!cand.length) return;
  const dark = lines.map((l) => l.color).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => ({ c, v: parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16) })).sort((a, b) => a.v - b.v)[0];
  if (!dark || dark.v > 200) return;
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ch = info.channels, rgbOf = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const D = rgbOf(dark.c), dist = (o: number, c: number[]) => Math.abs(data[o] - c[0]) + Math.abs(data[o + 1] - c[1]) + Math.abs(data[o + 2] - c[2]);
  for (const l of cand) {
    const F = rgbOf(l.color), x0 = Math.max(0, Math.floor(l.x) - 8), x1 = Math.min(W - 1, Math.ceil(l.x + l.w) + 8), y0 = Math.max(0, Math.floor(l.y) - 8), y1 = Math.min(H - 1, Math.ceil(l.y + l.h) + 8);
    let fill = 0, ring = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const o = (y * W + x) * ch;
      if (dist(o, F) < 40) { fill++; continue; }
      if (dist(o, D) >= 60) continue;
      let near = false;
      for (let d = 1; d <= 7 && !near; d += 3) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && dist((yy * W + xx) * ch, F) < 40) { near = true; break; } }
      if (near) ring++;
    }
    if (fill > 500 && ring > 0.03 * fill) { l.fx = [{ color: dark.c, dx: 0, dy: 0 }, ...(l.fx ?? [])]; l.layers = [...new Set([...(l.layers ?? []), dark.c])]; }
  }
}
