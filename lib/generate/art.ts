// Topic artwork: the big illustrations a look book puts on its pages (a planet, a row of hearts, a bolt) belong to that page's TOPIC,
// not to the look book. The template says where the artwork goes and what it looks like; for each carousel the model draws a fresh one
// for the topic as an SVG, in the look book's own style, and the app checks it before it is ever drawn on a slide.
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { llmCall } from "../llm/router";
import { LANGUAGES } from "./platforms";
import { plain } from "./validate";
import { getCarousel, type Lang, type SlideCopy } from "../db/carousels";
import type { Ctx } from "./ctx";

export type ArtBox = { x: number; y: number; w: number; h: number };
const TAGS = new Set(["g", "path", "circle", "ellipse", "rect", "polygon", "polyline", "line", "defs", "lineargradient", "radialgradient", "stop", "clippath", "pattern", "mask"]);
const ATTRS = new Set(["id", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "fill-opacity", "stroke-opacity", "opacity", "fill-rule", "clip-rule", "clip-path", "mask", "transform", "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform", "patternunits", "patterntransform", "maskunits", "clippathunits", "fx", "fy", "color", "mask-type"]);
const CANON: Record<string, string> = { lineargradient: "linearGradient", radialgradient: "radialGradient", clippath: "clipPath", gradientunits: "gradientUnits", gradienttransform: "gradientTransform", patternunits: "patternUnits", patterntransform: "patternTransform", maskunits: "maskUnits", clippathunits: "clipPathUnits" };
const MAX_SVG = 60_000;

/** Keep only plain vector shapes. Anything else (script, text, images, links, styles, events, external references) is a hard no: the artwork is model output. */
export function sanitizeSvg(raw: string, w: number, h: number): string {
  const body = raw.trim();
  if (body.length > MAX_SVG) throw new Error("the artwork is too large");
  if (/<!|<\?|&#|&[a-z]+;|<!\[CDATA/i.test(body)) throw new Error("the artwork has markup that is not allowed");
  const m = /^<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i.exec(body);
  if (!m) throw new Error("the artwork is not a single <svg> element");
  const inner = m[1], out: string[] = [], stack: string[] = []; let pos = 0, shapes = 0;
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g; let t: RegExpExecArray | null;
  while ((t = re.exec(inner))) {
    if (inner.slice(pos, t.index).trim()) throw new Error("the artwork has text content (no text allowed)");
    pos = re.lastIndex;
    const close = !!t[1], tag = t[2].toLowerCase(), self = !!t[4];
    if (!TAGS.has(tag)) throw new Error(`the artwork uses <${tag}>, which is not allowed`);
    const name = CANON[tag] ?? tag;
    if (close) { if (stack.pop() !== name) throw new Error("the artwork markup is unbalanced"); out.push(`</${name}>`); continue; }
    const attrs: string[] = [], ar = /([a-zA-Z][\w:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g; let a: RegExpExecArray | null, consumed = 0;
    while ((a = ar.exec(t[3]))) {
      consumed += a[0].length; const k = a[1].toLowerCase(), v = a[3] ?? a[4] ?? "";
      if (!ATTRS.has(k)) throw new Error(`the artwork uses the attribute "${k}", which is not allowed`);
      if (/url\(/i.test(v) && !/^url\(#[\w-]+\)$/.test(v.trim())) throw new Error("the artwork references something outside itself");
      if (/javascript:|data:|@import|expression\(/i.test(v) || /[<>]/.test(v)) throw new Error("the artwork has a value that is not allowed");
      attrs.push(`${CANON[k] ?? k}="${v.replace(/"/g, "&quot;")}"`);
    }
    if (t[3].trim().replace(/([a-zA-Z][\w:-]*)\s*=\s*("[^"]*"|'[^']*')/g, "").trim()) throw new Error("the artwork has malformed attributes");
    if (!["g", "defs", "lineargradient", "radialgradient", "clippath", "pattern", "mask", "stop"].includes(tag)) shapes++;
    out.push(`<${name}${attrs.length ? " " + attrs.join(" ") : ""}${self ? "/>" : ">"}`); if (!self) stack.push(name);
  }
  if (inner.slice(pos).trim()) throw new Error("the artwork has text content (no text allowed)");
  if (stack.length) throw new Error("the artwork markup is unbalanced");
  if (shapes < 2) throw new Error("the artwork is nearly empty");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" overflow="hidden">${out.join("")}</svg>`;
}

const Out = z.object({ subject: z.string().describe("what you drew, in a few words"), svg: z.string().describe("one complete <svg> element, no text, no images") });
const failed = new Set<string>();

/** The look book's own example drawing for this spot (about its sample topic). Shown in template previews, and given to the model as a style example. */
export function sampleArt(kitDir: string, manifest: { archetypes: { id: string; art?: { box: ArtBox; sample?: string } }[] }, archetypeId: string): { svg: string; box: ArtBox } | undefined {
  const a = manifest.archetypes.find((x) => x.id === archetypeId)?.art;
  if (!a?.sample || !/^[\w./-]+\.svg$/.test(a.sample) || a.sample.includes("..")) return undefined;
  try { return { svg: sanitizeSvg(readFileSync(path.join(kitDir, "..", a.sample), "utf8"), a.box.w, a.box.h), box: a.box }; } catch { return undefined; }
}
export const artSpecOf = (ctx: Ctx, archetype: string) => ctx.manifest.archetypes.find((a) => a.id === archetype)?.art;

async function reference(ctx: Ctx, file?: string): Promise<Buffer | null> {
  if (!file || !/^[\w./-]+\.png$/.test(file) || file.includes("..")) return null;
  return fs.readFile(path.join(ctx.kitDir, "..", file)).catch(() => null);
}

/** Draw the artwork for this slide's topic. Throws when the model's drawing is not usable; callers decide whether the slide can go without it. */
export async function drawArt(ctx: Ctx, opts: { carouselId: number; topic: string; lang: Lang; slide: SlideCopy; note?: string; previous?: string }): Promise<{ svg: string; subject: string }> {
  const spec = artSpecOf(ctx, opts.slide.archetype); if (!spec) throw new Error("This template has no artwork area.");
  const { box } = spec, colors = Object.entries(ctx.manifest.vars.colors).map(([k, v]) => `${k.replace(/^--c-/, "")}: ${v}`).join(", ");
  const ref = await reference(ctx, spec.ref), sample = sampleArt(ctx.kitDir, ctx.manifest, opts.slide.archetype);
  const system = [
    `You are the illustrator for the brand "${ctx.spec.brand.name}". Each post carries one big illustration of ITS OWN topic, drawn in the brand's illustration style.`,
    `You return one SVG. It is checked by code: only shapes are allowed (g, path, circle, ellipse, rect, polygon, polyline, line, defs, gradients, clipPath, pattern, mask). NO text, NO images, NO style or script elements, NO external references. Use fill/stroke attributes directly.`,
    `Canvas: ${box.w}x${box.h} units, viewBox 0 0 ${box.w} ${box.h}. Anything outside the canvas is cut off, so you may bleed shapes past an edge on purpose when the brief says the art bleeds off the slide.`,
    `Colours: use ONLY these brand colours (hex): ${colors}. Never invent other colours.`,
    `Style of this template's artwork: ${spec.brief}`,
    sample ? `An example drawing for another topic, in the right style (do not reuse its subject, draw the topic's own):\n${sample.svg}` : "",
    ref ? `The attached image shows the look book's own artwork for this spot. Match its drawing style exactly (outline weight, flat fills, offset shadow, highlight, halftone dots). Do NOT copy its subject: draw the subject of the topic given.` : "",
    `Keep it simple and bold: a handful of strong shapes (15 to 60 elements), instantly readable at thumbnail size, no fine detail. Halftone dots are a <pattern> of small circles.`,
  ].filter(Boolean).join("\n");
  const copy = Object.entries(opts.slide.slots).filter(([, v]) => v?.trim()).map(([k, v]) => `${k}: ${plain(v)}`).join(" | ");
  const user = [`Topic of the post: ${opts.topic}`, `Language of the post: ${LANGUAGES[opts.lang]}`, `Text on this slide (the illustration must fit it, never repeat it): ${copy || "(none yet)"}`,
    opts.note ? `Owner's instruction for this drawing: ${opts.note}` : "", opts.previous ? `The current drawing (change it as asked, otherwise keep its idea):\n${opts.previous.slice(0, 6000)}` : "",
    "Draw the illustration now."].filter(Boolean).join("\n\n");
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data } = await llmCall({ stage: "carousel.art", tier: "vision_strong", system, user: attempt ? `${user}\n\nYour previous drawing was rejected: ${lastErr}. Fix exactly that.` : user, images: ref ? [ref] : undefined, schema: Out, carouselId: opts.carouselId, maxOutTokens: 9000, timeoutMs: 150000 });
    try { return { svg: sanitizeSvg(data.svg, box.w, box.h), subject: data.subject.slice(0, 80) }; } catch (e: any) { lastErr = String(e.message); }
  }
  throw new Error(lastErr);
}

/** Give a slide its artwork if its template has an artwork area and it has none yet. Never fatal: a slide without artwork is still a good slide. */
export async function ensureArt(ctx: Ctx, dir: string, s: SlideCopy): Promise<void> {
  if (s.art || !artSpecOf(ctx, s.archetype) || process.env.ART_OFF === "1") return;
  const id = Number(path.basename(dir)), c = Number.isFinite(id) ? getCarousel(id) : null; if (!c) return;
  const key = `${id}:${s.idx}:${s.archetype}`; if (failed.has(key)) return;
  try { const a = await drawArt(ctx, { carouselId: id, topic: c.topic, lang: c.language, slide: s }); s.art = { svg: a.svg, subject: a.subject }; }
  catch { failed.add(key); }
}
