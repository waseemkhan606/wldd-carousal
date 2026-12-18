// Pictures the owner supplies for slides that need one from outside (a poster, a person, a product, a screenshot).
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { SlideImage } from "../db/carousels";
import type { RenderDiag } from "../render/renderer";

export type Box = { x: number; y: number; w: number; h: number };
const MAX_BYTES = 12 * 1024 * 1024;

/** Check, normalise (size, orientation, format) and store an uploaded picture. Returns the stored file name (relative to the carousel folder) and its size. */
export async function storeImage(carouselDir: string, idx: number, bytes: Buffer): Promise<{ file: string; w: number; h: number }> {
  if (!bytes.length) throw new Error("The file is empty.");
  if (bytes.length > MAX_BYTES) throw new Error("That image is larger than 12 MB. Use a smaller file.");
  let meta;
  try { meta = await sharp(bytes, { limitInputPixels: 80_000_000 }).metadata(); } catch { throw new Error("That file is not an image the app can read. Use a JPG, PNG or WebP."); }
  if (!meta.format || !["jpeg", "png", "webp", "gif", "avif", "heif"].includes(meta.format)) throw new Error("Use a JPG, PNG or WebP image.");
  const pipe = sharp(bytes, { limitInputPixels: 80_000_000 }).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true });
  const alpha = !!meta.hasAlpha, ext = alpha ? "png" : "jpg";
  const out = await (alpha ? pipe.png() : pipe.jpeg({ quality: 90 })).toBuffer({ resolveWithObject: true });
  const dir = path.join(carouselDir, "images"); await fs.mkdir(dir, { recursive: true });
  const file = path.join("images", `slide-${idx}-${Date.now()}.${ext}`);
  await fs.writeFile(path.join(carouselDir, file), out.data);
  return { file, w: out.info.width, h: out.info.height };
}

export async function removeImageFile(carouselDir: string, file?: string) {
  if (!file || !/^images\/slide-\d+-\d+\.(jpg|png)$/.test(file)) return; // only files this module wrote
  await fs.rm(path.join(carouselDir, file), { force: true }).catch(() => {});
}

export async function loadImage(carouselDir: string, img: SlideImage): Promise<{ dataUrl: string; w: number; h: number } | null> {
  if (!img.file || !/^images\/slide-\d+-\d+\.(jpg|png)$/.test(img.file)) return null;
  try {
    const buf = await fs.readFile(path.join(carouselDir, img.file)), m = await sharp(buf).metadata();
    return { dataUrl: `data:image/${img.file.endsWith(".png") ? "png" : "jpeg"};base64,${buf.toString("base64")}`, w: m.width ?? 1, h: m.height ?? 1 };
  } catch { return null; }
}

/**
 * Where a picture goes by default: the largest empty area of the slide (clear of every text box, the safe margins, the top and bottom bands
 * where counters, logos and handles sit), with the picture's own proportions. The owner can move and resize it afterwards.
 */
export function defaultBox(diag: RenderDiag, margins: { top: number; right: number; bottom: number; left: number }, aspect: number): Box {
  const C = 20, cols = 54, rows = 68, busy = new Uint8Array(cols * rows);
  const mark = (x: number, y: number, w: number, h: number) => { for (let r = Math.max(0, Math.floor(y / C)); r <= Math.min(rows - 1, Math.floor((y + h) / C)); r++) for (let c = Math.max(0, Math.floor(x / C)); c <= Math.min(cols - 1, Math.floor((x + w) / C)); c++) busy[r * cols + c] = 1; };
  mark(0, 0, 1080, Math.max(margins.top, 130)); mark(0, 1350 - Math.max(margins.bottom, 180), 1080, 400); mark(0, 0, Math.max(margins.left, 40), 1350); mark(1080 - Math.max(margins.right, 40), 0, 200, 1350);
  for (const s of Object.values(diag.slots)) if (s.rect && s.rect.w > 0 && s.rect.h > 0) mark(s.rect.x - 40, s.rect.y - 40, s.rect.w + 80, s.rect.h + 80);
  // largest empty rectangle (histogram method)
  const h = new Array(cols).fill(0); let best = { a: 0, r0: 0, r1: 0, c0: 0, c1: 0 };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) h[c] = busy[r * cols + c] ? 0 : h[c] + 1;
    const st: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const cur = c === cols ? 0 : h[c];
      while (st.length && h[st[st.length - 1]] >= cur) { const hh = h[st.pop()!], left = st.length ? st[st.length - 1] + 1 : 0, cw = c - left, fw = Math.min(cw, hh * aspect), fh = Math.min(hh, cw / aspect), a = fw * fh; if (a > best.a) best = { a, r0: r - hh + 1, r1: r, c0: left, c1: c - 1 }; } // scored by the picture that would fit, not the raw area
      st.push(c);
    }
  }
  const free: Box = best.a > 0 ? { x: best.c0 * C, y: best.r0 * C, w: (best.c1 - best.c0 + 1) * C, h: (best.r1 - best.r0 + 1) * C } : { x: 90, y: 400, w: 900, h: 450 };
  // the picture's proportions inside that area, centred
  let w = free.w, hh = w / aspect; if (hh > free.h) { hh = free.h; w = hh * aspect; }
  return { x: Math.round(free.x + (free.w - w) / 2), y: Math.round(free.y + (free.h - hh) / 2), w: Math.round(w), h: Math.round(hh) };
}

/** Keep the supplied picture when the model rewrites a slide: it may change what the brief says, never drop or move the file. */
export function mergeImage<T extends { image?: SlideImage; art?: { svg: string; subject?: string }; styles?: Record<string, unknown>; slots?: Record<string, string>; archetype?: string }>(old: T | undefined, next: T): T {
  const keep = old?.image;
  let out: T = !next.image ? (keep ? { ...next, image: keep } : next) : { ...next, image: { brief: next.image.brief, ...(keep?.file ? { file: keep.file, box: keep.box, fit: keep.fit } : {}) } };
  // the topic's illustration belongs to the post, not to the wording: it stays while the template stays
  if (old?.art && !next.art && (!next.archetype || next.archetype === old.archetype)) out = { ...out, art: old.art };
  // the owner's typography stays on text boxes that are still there (same template), whatever the model rewrote
  if (old?.styles && !next.styles && (!next.archetype || next.archetype === old.archetype)) {
    const live = next.slots ? Object.fromEntries(Object.entries(old.styles).filter(([k]) => k in next.slots!)) : old.styles;
    if (Object.keys(live).length) out = { ...out, styles: live };
  }
  return out;
}
