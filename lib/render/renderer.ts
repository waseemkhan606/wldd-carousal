// Playwright pool: one browser, one reusable page per kit. Text goes in via textContent, never as HTML.
import { chromium, type Browser, type Page } from "playwright";
import fs from "node:fs/promises";
import sharp from "sharp";
import path from "node:path";
import { PAGE_SCRIPT } from "./page-script";
import type { KitManifest } from "../ingest/kit";

const g = globalThis as unknown as { __browser?: Promise<Browser>; __pages?: Map<string, { page: Page; stamp: number }>; __queue?: Promise<unknown> };

async function browser(): Promise<Browser> {
  if (!g.__browser) {
    g.__browser = chromium.launch().catch((e) => {
      g.__browser = undefined;
      throw new Error(`Could not start Chromium (${e.message}). Run: npx playwright install chromium`);
    });
  }
  return g.__browser;
}
/** Text in the brand's own fonts, drawn black on white into a w x h box (canvas), returned as RGBA bytes (base64) with its width. Used at ingest to identify fonts by pixel comparison. */
export async function renderTextBitmaps(probeHtml: string, items: { text: string; family: string; weight: number; size: number; w: number; h: number; fit?: number }[]): Promise<{ width: number; ls: number; cw: number; ch: number; rgba: Buffer; fm?: { fa: number; fd: number; aa: number; ad: number } }[]> {
  const ctx = await (await browser()).newContext({ viewport: { width: 400, height: 300 } });
  try {
    const page = await ctx.newPage();
    await page.route(/^https?:/, (r) => r.abort());
    await page.goto("file://" + probeHtml);
    const raw = await page.evaluate(async (its) => {
      const out: { width: number; ls: number; cw: number; ch: number; b64: string; fm: { fa: number; fd: number; aa: number; ad: number } }[] = [];
      for (const it of its) {
        const f = `${it.weight} ${it.size}px "${it.family}"`; try { await document.fonts.load(f, it.text); } catch { /* unknown face: falls back, caught by the caller's tolerance */ }
        const cv = document.createElement("canvas"); cv.width = Math.max(8, Math.ceil(it.w)); cv.height = Math.max(8, Math.ceil(it.h));
        const c = cv.getContext("2d", { willReadFrequently: true })!; c.fillStyle = "#fff"; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = "#000"; c.font = f; c.textBaseline = "middle";
        c.textBaseline = "alphabetic"; const mt = c.measureText(it.text), width = mt.width; c.textBaseline = "middle"; let ls = 0; // vertical metrics per px: where the ink sits in a CSS line box
        const fm = { fa: (mt.fontBoundingBoxAscent ?? 0) / it.size, fd: (mt.fontBoundingBoxDescent ?? 0) / it.size, aa: (mt.actualBoundingBoxAscent ?? 0) / it.size, ad: (mt.actualBoundingBoxDescent ?? 0) / it.size };
        // draw at the PDF line's real width (letter-spacing makes up the difference): optical-size cuts and tracking change width, not weight
        if (it.fit && it.text.length > 1) { ls = Math.max(-0.12 * it.size, Math.min(0.2 * it.size, (it.fit - width) / it.text.length)); (c as any).letterSpacing = ls + "px"; }
        c.fillText(it.text, 8, cv.height / 2);
        const d = c.getImageData(0, 0, cv.width, cv.height).data; let s = ""; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192));
        out.push({ width, ls, cw: cv.width, ch: cv.height, b64: btoa(s), fm });
      }
      return out;
    }, items);
    return raw.map((r) => ({ width: r.width, ls: r.ls, cw: r.cw, ch: r.ch, rgba: Buffer.from(r.b64, "base64"), fm: r.fm }));
  } finally { await ctx.close(); }
}

export async function closeBrowser() {
  if (g.__browser) { await (await g.__browser).close(); g.__browser = undefined; g.__pages = undefined; }
}

async function kitPage(kitDir: string): Promise<Page> {
  const stamp = (await fs.stat(path.join(kitDir, "kit.css"))).mtimeMs;
  const pages = (g.__pages ??= new Map());
  const hit = pages.get(kitDir);
  if (hit && hit.stamp === stamp) return hit.page;
  await hit?.page.close();
  const ctx = await (await browser()).newContext({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  // Kits must be self-contained: anything that tries to leave the machine is a kit bug, so fail it loudly.
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto("file://" + path.join(kitDir, "shell.html"));
  await page.evaluate(PAGE_SCRIPT);
  pages.set(kitDir, { page, stamp });
  return page;
}

/** Counters for the e2e report: every render runs the text-integrity assertion. */
export const renderStats = { renders: 0, integrityChecks: 0, integrityFailures: 0 };

export type SlotDiag = { size: number; overflow: boolean; textOk: boolean; rect?: { x: number; y: number; w: number; h: number }; elW?: number; ls?: number; ff?: string; lh?: number; color?: string; bg?: string; bd?: string };
export type RenderDiag = {
  rootBg?: string; rootSize: { w: number; h: number }; contentOverflow: boolean; missingFonts: string[]; slots: Record<string, SlotDiag>;
  missingSlots: string[]; extraSlots: string[]; furniture: string[]; furnitureMisplaced: string[]; collisions: string[]; furnStats?: Record<string, SlotDiag>; words?: { t: string; n: string; x: number; y: number; w: number; h: number }[];
};
export type RenderResult = { png: Buffer; diag: RenderDiag; problems: string[] };

export type RenderInput = {
  kitDir: string; manifest: KitManifest; archetypeId: string; slots: Record<string, string>;
  vars: { idx: number | string; total: number | string; handle?: string; brand?: string };
  caps?: Record<string, number>; // per-slot font-size ceilings (consistent type size across a carousel)
  styles?: Record<string, import("../db/carousels").SlotStyle>; // owner's typography overrides per slot (font, size, alignment, colour, nudge)
  image?: { dataUrl: string; box: { x: number; y: number; w: number; h: number }; fit: "cover" | "contain" }; // a picture the owner supplied, laid over the artwork and under the text
  art?: { svg: string; box: { x: number; y: number; w: number; h: number } }; // this topic's illustration (checked SVG), above the artwork and under everything else
  polish?: boolean; // generation-time typography (balanced headlines, no orphans); off at ingest so kits are measured against the reference as-is
};

/** Serialise renders on the shared page (one page per kit; DOM is mutated per render). */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = (g.__queue ?? Promise.resolve()).then(fn, fn);
  g.__queue = next.catch(() => {});
  return next;
}

export function renderSlide(inp: RenderInput): Promise<RenderResult> {
  return enqueue(async () => {
    if (!inp.manifest.margins) throw new Error("This kit was built by an older compiler (no safe-area margins in its manifest). Rebuild the kit.");
    const a = inp.manifest.archetypes.find((x) => x.id === inp.archetypeId);
    if (!a) throw new Error(`Unknown archetype "${inp.archetypeId}"`);
    const html = await fs.readFile(path.join(inp.kitDir, a.file), "utf8");
    const page = await kitPage(inp.kitDir);
    const diag: RenderDiag = await page.evaluate(
      `window.__cs.render(${JSON.stringify({ html, slots: inp.slots, vars: inp.vars, families: inp.manifest.families, slotNames: a.slots.map((s) => s.name), furniturePositions: inp.manifest.furniture, margins: inp.manifest.margins, polish: !!inp.polish, styles: inp.styles ?? {}, caps: inp.caps ?? {}, kinds: Object.fromEntries(a.slots.map((s) => [s.name, s.kind])) })})`,
    );
    const problems = diagnosticsToProblems(diag, a.slots.filter((s) => !s.optional).map((s) => s.name));
    renderStats.renders++; renderStats.integrityChecks += Object.keys(diag.slots).length; renderStats.integrityFailures += problems.filter((p) => p.startsWith("TEXT_INTEGRITY")).length;
    if (inp.art) {
      await page.evaluate((ar) => {
        const root = document.getElementById("root")!, slide = root.firstElementChild as HTMLElement | null; if (!slide) return;
        const el = document.createElement("div"); el.setAttribute("data-topic-art", "1");
        el.style.cssText = `position:absolute;left:${ar.box.x}px;top:${ar.box.y}px;width:${ar.box.w}px;height:${ar.box.h}px;overflow:hidden;pointer-events:none`;
        el.innerHTML = ar.svg;
        const plate = Array.from(slide.children).find((c) => c.tagName === "IMG");
        if (plate) plate.after(el); else slide.prepend(el);
      }, inp.art);
    }
    if (inp.image) {
      await page.evaluate(async (im) => {
        const root = document.getElementById("root")!, slide = root.firstElementChild as HTMLElement | null; if (!slide) return;
        const el = document.createElement("img"); el.setAttribute("data-user-image", "1"); el.alt = "";
        el.style.cssText = `position:absolute;left:${im.box.x}px;top:${im.box.y}px;width:${im.box.w}px;height:${im.box.h}px;object-fit:${im.fit};border-radius:12px`;
        el.src = im.dataUrl; await el.decode().catch(() => {});
        const plate = Array.from(slide.children).find((c) => c.tagName === "IMG"); // above the artwork, below every text box
        if (plate) plate.after(el); else slide.prepend(el);
      }, inp.image);
    }
    const png = await page.locator("#root").screenshot({ type: "png" });
    const { w, h } = pngSize(png);
    if (w !== 1080 || h !== 1350) problems.push(`PNG is ${w}x${h}, expected 1080x1350`);
    problems.push(...(await inkProblems(page, png, diag, inp.slots)));
    return { png, diag, problems };
  });
}

export function pngSize(b: Buffer) {
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/** Hard failures (fonts, text integrity, geometry) vs. content problems (overflow) are both "problems"; callers decide. */
export function diagnosticsToProblems(d: RenderDiag, required: string[]): string[] {
  const p: string[] = [];
  if (d.missingFonts.length) p.push(`FONT_LOAD: ${d.missingFonts.join(", ")}`);
  if (d.rootSize.w !== 1080 || d.rootSize.h !== 1350) p.push(`Root is ${d.rootSize.w}x${d.rootSize.h}, must be exactly 1080x1350`);
  if (d.contentOverflow) p.push("Content spills outside the 1080x1350 root");
  for (const n of d.missingSlots) if (required.includes(n)) p.push(`Slot "${n}" is missing from the template`);
  for (const [n, s] of Object.entries(d.slots)) {
    if (!s.textOk) p.push(`TEXT_INTEGRITY: slot "${n}" DOM text differs from the validated text`);
    if (s.overflow) p.push(`OVERFLOW: slot "${n}" does not fit inside its box and the safe margins even at its minimum size`);
  }
  p.push(...d.furnitureMisplaced.map((m) => `Furniture: ${m}`));
  p.push(...(d.collisions ?? []).map((c) => `COLLISION: text of ${c}`));
  return p;
}

/**
 * The DOM can say a slot has text while the pixels show nothing (a mask/clip-path on a container, a covering layer,
 * text coloured like its background). Differential test: render again with slot text hidden; if a slot's rectangle is
 * pixel-identical either way, its text was never visible. Absolute contrast can't work (textured backgrounds).
 */
export async function inkProblems(page: Page, png: Buffer, diag: RenderDiag, slots: Record<string, string>): Promise<string[]> {
  const targets = Object.entries(diag.slots).filter(([n, s]) => s.rect && (slots[n] ?? "").replace(/\*/g, "").trim() && s.rect.w >= 2 && s.rect.h >= 2);
  if (!targets.length) return [];
  await page.evaluate(`document.querySelectorAll("[data-slot]").forEach((e) => { e.style.visibility = "hidden"; })`);
  const blank = await page.locator("#root").screenshot({ type: "png" });
  const [a, b] = await Promise.all([sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true }), sharp(blank).removeAlpha().raw().toBuffer()]);
  const W = a.info.width, ch = a.info.channels;
  const out: string[] = [];
  for (const [name, s] of targets) {
    const r = s.rect!;
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y)), x1 = Math.min(W, Math.ceil(r.x + r.w)), y1 = Math.min(a.info.height, Math.ceil(r.y + r.h));
    let changed = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const o = (y * W + x) * ch;
      if (Math.abs(a.data[o] - b[o]) + Math.abs(a.data[o + 1] - b[o + 1]) + Math.abs(a.data[o + 2] - b[o + 2]) > 30) changed++;
    }
    if (changed < 12) out.push(`INVISIBLE: slot "${name}" has text in the DOM but shows no visible ink in the render. Likely cause: a mask-image/clip-path/opacity on it or a container, a layer covering it, or text coloured like its background. Never put mask or clip-path on an element that contains slots; apply it to a separate decorative sibling.`);
  }
  return out;
}
