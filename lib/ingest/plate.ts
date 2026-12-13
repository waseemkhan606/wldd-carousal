// Background plate: the sample post exactly as the PDF draws it (paper texture, ruled lines, margin rule, stamp frames, boxes,
// logo, gradients), with only the TEXT erased. The templates then redraw the text live on top, so everything that is not copy is
// replicated pixel for pixel instead of being re-described by a model. Text lives in the PDF as vector outlines, so it cannot be
// filtered out of the file: inside every measured text line box, the pixels painted in that line's ink colour (plus a 2px halo for
// anti-aliasing) are replaced by the nearest clean pixel on the same row, which keeps ruled lines, textures and frames intact.
import sharp from "sharp";
import type { PageGeometry, GShape } from "./geometry";
import { prepareLines } from "./skeleton";

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export async function makePlate(g: PageGeometry): Promise<Buffer> {
  const { data, info } = await sharp(g.referencePng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ch = 3, out = Buffer.from(data);
  const mask = new Uint8Array(W * H);
  const hosts = g.shapes.filter((sh) => sh.fill && sh.w > 60 && sh.h > 30 && sh.w < 1000 && sh.h < 700 && g.lines.some((t) => t.text.trim() && t.x + t.w / 2 >= sh.x && t.x + t.w / 2 <= sh.x + sh.w && t.y + t.h / 2 >= sh.y && t.y + t.h / 2 <= sh.y + sh.h));
  for (const l of g.lines) {
    if (!l.text.trim() || !/^#[0-9a-f]{6}$/i.test(l.color)) continue;
    const pad = l.layers ? Math.max(4, Math.round(0.07 * l.h)) : 4; // an offset shadow reaches beyond the measured box
    const lm = new Uint8Array(W * H); // this line's own ink pixels (merged into the plate mask after the dot filter below)
    for (const col of new Set([l.color, ...(l.layers ?? [])])) {
    if (!/^#[0-9a-f]{6}$/i.test(col)) continue;
    const ink = rgb(col);
    // display type: the measured line box is far taller than the glyphs, and anything inside it but outside the glyphs is not text
    const gy0 = l.inkY ? Math.floor(l.inkY[0]) - pad : -Infinity, gy1 = l.inkY ? Math.ceil(l.inkY[1]) + pad : Infinity;
    const x0 = Math.max(0, Math.floor(l.x) - pad), x1 = Math.min(W - 1, Math.ceil(l.x + l.w) + pad), y0 = Math.max(0, Math.floor(l.y) - pad, gy0), y1 = Math.min(H - 1, Math.ceil(l.y + l.h) + pad, gy1);
    // a pixel is text if it is clearly closer to the ink than to the background of its own row
    for (let y = y0; y <= y1; y++) {
      const bgO = (y * W + Math.max(0, x0 - 1)) * ch;
      for (let x = x0; x <= x1; x++) {
        const o = (y * W + x) * ch, d = Math.abs(data[o] - ink[0]) + Math.abs(data[o + 1] - ink[1]) + Math.abs(data[o + 2] - ink[2]);
        const dBg = Math.abs(data[o] - data[bgO]) + Math.abs(data[o + 1] - data[bgO + 1]) + Math.abs(data[o + 2] - data[bgO + 2]);
        const dBgInk = Math.abs(data[bgO] - ink[0]) + Math.abs(data[bgO + 1] - ink[1]) + Math.abs(data[bgO + 2] - ink[2]); // text drawn at partial opacity sits between the background and the ink
        if (dBg > 18 && d < Math.max(dBgInk * 0.95, 60)) lm[y * W + x] = 1;
      }
    }
    }
    {
      const bx0 = Math.max(0, Math.floor(l.x) - pad), bx1 = Math.min(W - 1, Math.ceil(l.x + l.w) + pad), by0 = Math.max(0, Math.floor(l.y) - pad, l.inkY ? Math.floor(l.inkY[0]) - pad : 0), by1 = Math.min(H - 1, Math.ceil(l.y + l.h) + pad, l.inkY ? Math.ceil(l.inkY[1]) + pad : H);
      // Big type is made of large connected shapes; a pattern behind it (halftone dots, hatching) in the same colour is many tiny ones.
      // Without this filter every dot inside the headline's box is "ink" and the pattern is wiped out under the whole headline.
      if (l.estFontPx >= 60) {
        const minArea = 0.01 * l.estFontPx * l.estFontPx, seen = new Uint8Array(W * H), stack: number[] = [];
        for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
          const i0 = y * W + x; if (!lm[i0] || seen[i0]) continue;
          const comp: number[] = []; stack.push(i0); seen[i0] = 1;
          while (stack.length) { const i = stack.pop()!; comp.push(i); const cx = i % W, cy = (i / W) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = cx + dx, yy = cy + dy; if (xx < bx0 || xx > bx1 || yy < by0 || yy > by1) continue; const j = yy * W + xx; if (lm[j] && !seen[j]) { seen[j] = 1; stack.push(j); } } }
          if (comp.length < minArea) for (const i of comp) lm[i] = 0;
        }
      }
      // A card / slip that carries other text but not this line sits over this line's box (a tag lying across a headline): its pixels are not this text.
      const inside = (sh: GShape, x: number, y: number, grow = 0) => { const a = -((sh.rotationDeg ?? 0) * Math.PI) / 180, dx = x - (sh.x + sh.w / 2), dy = y - (sh.y + sh.h / 2); return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= sh.w / 2 + grow && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= sh.h / 2 + grow; };
      const own = (sh: GShape) => inside(sh, l.x + l.w / 2, l.y + l.h / 2);
      const foreign = hosts.filter((sh) => !own(sh));
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) if (lm[y * W + x] && !foreign.some((sh) => inside(sh, x, y, -3))) mask[y * W + x] = 1;
    }
    {
    const x0 = Math.max(0, Math.floor(l.x) - pad), x1 = Math.min(W - 1, Math.ceil(l.x + l.w) + pad), y0 = Math.max(0, Math.floor(l.y) - pad, l.inkY ? Math.floor(l.inkY[0]) - pad : 0), y1 = Math.min(H - 1, Math.ceil(l.y + l.h) + pad, l.inkY ? Math.ceil(l.inkY[1]) + pad : H);
    // 2px halo: anti-aliased edges
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (mask[y * W + x] === 1) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const yy = y + dy, xx = x + dx; if (yy >= y0 && yy <= y1 && xx >= x0 && xx <= x1 && !mask[yy * W + xx]) mask[yy * W + xx] = 2; }
    }
  }
  // A tilted run of text is erased as one rotated band (its letters are separate measured lines whose boxes each cover only part of it).
  for (const l of prepareLines(g)) {
    if (!l.rotationDeg || !/^#[0-9a-f]{6}$/i.test(l.color)) continue;
    const band = new Uint8Array(W * H), ink = rgb(l.color), a = -(l.rotationDeg * Math.PI) / 180, cx = l.x + l.w / 2, cy = l.y + l.h / 2, hw = l.w / 2 + 6, hh = l.h / 2 + 6, rad = Math.ceil(Math.hypot(hw, hh));
    for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(H - 1, Math.ceil(cy + rad)); y++) for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(W - 1, Math.ceil(cx + rad)); x++) {
      const dx = x - cx, dy = y - cy;
      if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) > hw || Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) > hh) continue;
      const o = (y * W + x) * ch;
      if (Math.abs(data[o] - ink[0]) + Math.abs(data[o + 1] - ink[1]) + Math.abs(data[o + 2] - ink[2]) < 150) band[y * W + x] = 1;
    }
    // soft edges of the letters: two pixels around what is ink
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) if (band[y * W + x] === 1) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const i = (y + dy) * W + x + dx; if (!band[i]) band[i] = 2; }
    for (let i = 0; i < band.length; i++) if (band[i]) mask[i] = 1;
  }
  // The edges of drawn shapes (a slip's border, a card's outline) are often the same colour as the text on them and run through the
  // text's box. They are not text: pixels on a shape's stroke are never erased.
  const strokes = g.shapes.filter((s) => s.stroke && s.w > 40 && s.h > 20 && !(s.w > 1000 && s.h > 1200));
  if (strokes.length) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!mask[y * W + x]) continue;
      for (const s of strokes) {
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2, a = -((s.rotationDeg ?? 0) * Math.PI) / 180, dx = x - cx, dy = y - cy;
        const u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a), ex = Math.abs(u) - s.w / 2, ey = Math.abs(v) - s.h / 2;
        const d = ex > 0 || ey > 0 ? Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) : -Math.max(ex, ey);
        if (d <= 5) { mask[y * W + x] = 0; break; }
      }
    }
  }
  // fill: a short gap (a thin stroke) is bridged along its row, which keeps ruled lines, edges and frames intact. A wide gap (the
  // inside of a big glyph, a wide shadow) would smear a row interpolation across any texture, so there the nearest clean pixel above
  // or below in the same column is copied instead, picking the one whose colour fits the clean pixels beside the gap.
  const clean = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && !mask[y * W + x];
  const col = (x: number, y: number) => [data[(y * W + x) * ch], data[(y * W + x) * ch + 1], data[(y * W + x) * ch + 2]];
  const gap = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!mask[y * W + x]) continue;
      let a = x, b = x; while (a > 0 && mask[y * W + a]) a--; while (b < W - 1 && mask[y * W + b]) b++;
      const left = mask[y * W + a] ? null : a, right = mask[y * W + b] ? null : b;
      const o = (y * W + x) * ch, run = b - a - 1;
      if (run > 14) {
        let up = y, dn = y; while (up > 0 && mask[up * W + x]) up--; while (dn < H - 1 && mask[dn * W + x]) dn++;
        const cu = clean(x, up), cd = clean(x, dn);
        if (cu || cd) {
          const side = [left !== null ? col(left, y) : null, right !== null ? col(right, y) : null].filter(Boolean) as number[][];
          const fit = (yy: number) => (side.length ? Math.min(...side.map((c) => gap(c, col(x, yy)))) : 0) + Math.abs(yy - y) * 0.4;
          const yy = cu && cd ? (fit(up) <= fit(dn) ? up : dn) : cu ? up : dn;
          for (let c = 0; c < ch; c++) out[o + c] = data[(yy * W + x) * ch + c];
          continue;
        }
      }
      if (left !== null && right !== null) { const t = (x - left) / Math.max(1, right - left); for (let c = 0; c < ch; c++) out[o + c] = Math.round(data[(y * W + left) * ch + c] * (1 - t) + data[(y * W + right) * ch + c] * t); }
      else { const s = ((left ?? right ?? x) + y * W) * ch; for (let c = 0; c < ch; c++) out[o + c] = data[s + c]; }
    }
  }
  // Best source of all: the PDF's own artwork with the glyphs left out. Where it provably matches the reference (everywhere outside the
  // erased area) and the erased area really changed in it (the text was glyphs), it replaces the reconstruction, dots and all.
  if (g.textlessPng) {
    const tl = (await sharp(g.textlessPng).removeAlpha().raw().toBuffer({ resolveWithObject: true }));
    if (tl.info.width === W && tl.info.height === H) {
      let diff = 0, n = 0; const big: number[] = [];
      for (let y = 0; y < H; y += 5) for (let x = 0; x < W; x += 5) if (!mask[y * W + x]) { const o = (y * W + x) * ch, d = Math.abs(data[o] - tl.data[o]) + Math.abs(data[o + 1] - tl.data[o + 1]) + Math.abs(data[o + 2] - tl.data[o + 2]); big.push(d); diff += d; n++; }
      big.sort((p, q) => p - q);
      let changed = 0, m = 0; for (let i = 0; i < mask.length; i += 3) if (mask[i]) { m++; const o = i * ch; if (Math.abs(data[o] - tl.data[o]) + Math.abs(data[o + 1] - tl.data[o + 1]) + Math.abs(data[o + 2] - tl.data[o + 2]) > 60) changed++; }
      const med = big[Math.floor(big.length / 2)] ?? 99, p90 = big[Math.floor(big.length * 0.9)] ?? 999;
      if (process.env.PLATE_DEBUG) console.error("textless match", { n, med, p90, mean: diff / Math.max(1, n), changed, m });
      if (n > 500 && med <= 6 && p90 <= 60 && m > 0 && changed / m > 0.5) {
        // the erased pixels, and everything inside each text line's box (plus a margin): leftover edge pixels of the glyphs are not caught by the mask
        const region = Uint8Array.from(mask);
        for (const l of g.lines) { if (!l.text.trim()) continue; for (let y = Math.max(0, Math.floor(l.y - 16)); y <= Math.min(H - 1, Math.ceil(l.y + l.h + 16)); y++) for (let x = Math.max(0, Math.floor(l.x - 16)); x <= Math.min(W - 1, Math.ceil(l.x + l.w + 16)); x++) region[y * W + x] = 1; }
        for (let i = 0; i < region.length; i++) if (region[i]) { const o = i * ch; for (let c = 0; c < ch; c++) out[o + c] = tl.data[o + c]; }
        return sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
      }
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}
