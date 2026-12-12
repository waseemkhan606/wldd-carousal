// Pixel comparison of text: reduce a region to an "ink mask" (which pixels belong to the glyphs) and compare two masks by
// intersection-over-union after aligning their ink bounding boxes. Shared by font identification (candidate fonts rendered in the
// browser vs. the PDF's pixels) and the end-of-ingest self-check (the finished template vs. the PDF).
export type Mask = { w: number; h: number; d: Uint8Array };
export type Box = { x: number; y: number; w: number; h: number };
const POOL = 2; // masks are max-pooled by 2: tolerant to sub-pixel anti-aliasing and 4x cheaper

/** Ink mask of a box of an RGB raw image. Background = the box's corner colours; ink = clearly far from it (adaptive: faint text counts). */
export function regionMask(data: Buffer | Uint8Array, W: number, H: number, box: Box, pad = 8): Mask {
  const x0 = Math.max(0, Math.floor(box.x) - pad), y0 = Math.max(0, Math.floor(box.y) - pad), x1 = Math.min(W - 1, Math.ceil(box.x + box.w) + pad), y1 = Math.min(H - 1, Math.ceil(box.y + box.h) + pad);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const px = (x: number, y: number) => { const o = (y * W + x) * 3; return [data[o], data[o + 1], data[o + 2]]; };
  const corners = [px(x0, y0), px(x1, y0), px(x0, y1), px(x1, y1)];
  const bg = [0, 1, 2].map((c) => [...corners].map((p) => p[c]).sort((a, b) => a - b)[1]); // median of the corners: one corner on a rule line or stamp edge cannot spoil it
  const dist = new Float32Array(bw * bh); let mx = 0;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const p = px(x0 + x, y0 + y), d = Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]); dist[y * bw + x] = d; if (d > mx) mx = d; }
  const thr = Math.max(60, 0.45 * mx), mw = Math.ceil(bw / POOL), mh = Math.ceil(bh / POOL), d = new Uint8Array(mw * mh);
  if (mx >= 90) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (dist[y * bw + x] > thr) d[Math.floor(y / POOL) * mw + Math.floor(x / POOL)] = 1;
  return { w: mw, h: mh, d };
}

/** Mask from a browser canvas (RGBA, black text on white), same pooling. */
export function canvasMask(rgba: Uint8Array | Buffer, w: number, h: number): Mask {
  const mw = Math.ceil(w / POOL), mh = Math.ceil(h / POOL), d = new Uint8Array(mw * mh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4] < 128) d[Math.floor(y / POOL) * mw + Math.floor(x / POOL)] = 1;
  return { w: mw, h: mh, d };
}

const bbox = (m: Mask) => { let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1, n = 0; for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.d[y * m.w + x]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, y0, x1, y1, n }; };

/** IoU of two masks after aligning their ink bounding boxes (top-left, +-1 cell jitter). 0..1. Also the ink-amount and size ratios (b relative to a). */
export function compareMasks(a: Mask, b: Mask): { iou: number; ink: number; wr: number; hr: number } {
  const A = bbox(a), B = bbox(b);
  if (!A.n || !B.n) return { iou: 0, ink: B.n && !A.n ? 9 : 0, wr: 0, hr: 0 };
  let best = 0;
  for (let jy = -1; jy <= 1; jy++) for (let jx = -1; jx <= 1; jx++) {
    const ox = A.x0 - B.x0 + jx, oy = A.y0 - B.y0 + jy; let inter = 0, uni = 0;
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      const av = a.d[y * a.w + x], bx = x - ox, by = y - oy, bv = bx >= 0 && by >= 0 && bx < b.w && by < b.h ? b.d[by * b.w + bx] : 0;
      if (av || bv) { uni++; if (av && bv) inter++; }
    }
    if (uni && inter / uni > best) best = inter / uni;
  }
  return { iou: best, ink: B.n / A.n, wr: (B.x1 - B.x0 + 1) / (A.x1 - A.x0 + 1), hr: (B.y1 - B.y0 + 1) / (A.y1 - A.y0 + 1) };
}
