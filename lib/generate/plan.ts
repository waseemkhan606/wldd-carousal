import { z } from "zod";
import { specDigest, loadPrompt, type StyleSpec } from "../ingest/spec";
import type { KitManifest } from "../ingest/kit";
import type { CopyData, Lang, SlideCopy } from "../db/carousels";
import { llmCall } from "../llm/router";
import { modelsFor } from "../llm/router";
import { getPricing, toInr } from "../llm/pricing";
import { LANGUAGES, PLATFORMS } from "./platforms";

const Slots = z.record(z.string(), z.string());
export const SlideSchema = z.object({
  idx: z.number().int(), archetype: z.string(), slots: Slots,
  overrides: z.object({ instagram: Slots.optional(), linkedin: Slots.optional() }).optional(),
  image: z.object({ brief: z.string() }).nullish().transform((v) => v ?? undefined), // only for a slide that needs a picture from outside
});
const Cap = z.object({ text: z.string(), hashtags: z.array(z.string()).default([]) });
export const CopySchema = z.object({ format: z.string().optional(), slides: z.array(SlideSchema).min(1), captions: z.object({ instagram: Cap, linkedin: Cap }), sources_note: z.string().optional() });
export const RepairSchema = z.object({ slides: z.array(SlideSchema).min(1), sources_note: z.string().optional(), captions: z.object({ instagram: Cap.optional(), linkedin: Cap.optional() }).optional() });

/** The look book, organised by what each part means for production. Every guideline is binding and carries its page. */
export function registerText(spec: StyleSpec, single?: Single | null): string {
  const gl = spec.guidelines.filter((g) => g.enabled && g.method !== "info" && !(single && carouselOnly(g)));
  if (!gl.length && !spec.formats.length) return "";
  const group = (title: string, cats: string[]) => { const rows = gl.filter((g) => cats.includes(g.category)); return rows.length ? `### ${title}\n${rows.map((g) => `- ${g.statement} [p.${g.page}]`).join("\n")}` : ""; };
  const carousels = spec.formats.filter((f) => f.kind === "carousel");
  return [`## Look book guidelines (every one is binding; [p.N] is the look book page)`,
    single ? `### Post format: ${single.format.name}, ${single.format.description}. This is ONE single post, not a carousel.` : carousels.length ? `### Carousel formats: choose ONE by topic and return its id as \`format\`\n${carousels.map((f) => `- ${f.id}: ${f.name}, ${f.description}${f.slides ? ` (${f.slides} slides in the look book; the requested slide count wins)` : ""}`).join("\n")}\n(Single-post formats exist but are not used for carousels: ${spec.formats.filter((f) => f.kind === "single").map((f) => f.name).join(", ") || "none"}.)` : "",
    group("Structure and content", ["structure", "content"]), group("Design (the templates already carry these; do not fight them)", ["design"]), group("Voice", ["voice"]), group("Captions", ["captions"]), group("Brand", ["brand"])].filter(Boolean).join("\n\n");
}

/** Static part first (prompt-cache friendly): instructions + compact spec digest + slot budgets. Same for every carousel of a brand. */
export async function buildSystem(spec: StyleSpec, manifest: KitManifest, promptFile = "copy.md", single?: Single | null): Promise<{ system: string; version: string }> {
  const p = await loadPrompt(promptFile);
  const budgets = manifest.archetypes.map((a) => `${a.id}: ${a.slots.map((s) => `${s.name}(${s.kind}) ≤${s.max_words}w/${s.max_chars}c${s.optional ? " optional" : ""}`).join("; ")}`).join("\n");
  const handle = spec.brand.handle ? `Instagram handle: ${spec.brand.handle}. LinkedIn handle: ${spec.brand.linkedin_handle ?? spec.brand.handle}.` : "";
  return { system: `${p.body}\n\n## Brand digest\n${specDigest(spec)}\n\n${registerText(spec, single)}\n\n## Slot budgets per archetype\n${budgets}\n\n${handle}`, version: p.version };
}

/**
 * Archetype per slide when the rules + kit determine it (first/last position rules, background rotation over the
 * "family" of body archetypes that shares the cover's id prefix). null = the model chooses. Pure code.
 */
export function planSequence(spec: StyleSpec, manifest: KitManifest, n: number, forced?: string): (string | null)[] {
  if (forced && n === 1) return [forced];
  const seq: (string | null)[] = Array(n).fill(null);
  const rules = [...spec.sequencing, ...spec.rules.filter((x) => x.enabled)].map((r) => r.machine).filter(Boolean) as { type: string; params: any }[];
  // The anatomy knows which templates are the carousel's cover and its inside slides (by the look book page they come from).
  const cover = spec.lookbook?.coverPage, inside = spec.lookbook?.insidePage;
  const byPage = (pg?: number) => (pg ? spec.archetypes.filter((a) => a.source_page === pg).map((a) => a.id) : []);
  const isCloser = (a: { id: string; purpose: string }) => /clos|outro|last|end/i.test(`${a.id} ${a.purpose}`);
  const first = (rules.find((r) => r.type === "position_archetype" && r.params.position === "first")?.params.archetype_id as string | undefined) ?? byPage(cover)[0];
  const last = (rules.find((r) => r.type === "position_archetype" && r.params.position === "last")?.params.archetype_id as string | undefined) ?? spec.archetypes.find(isCloser)?.id;
  if (first) seq[0] = first;
  if (last) seq[n - 1] = last;
  const alt = rules.find((r) => r.type === "alternate_background")?.params.tokens as string[] | undefined;
  if (alt?.length) {
    const insideIds = new Set(byPage(inside));
    const prefix = (first ?? "").split("-").length > 1 ? (first ?? "").split("-")[0] + "-" : "";
    // preferred pool: the templates drawn on the look book's "inside the carousel" page; fall back to the id-prefix family
    let pool = manifest.archetypes.filter((a) => a.id !== first && a.id !== last && insideIds.has(a.id));
    if (!pool.length) pool = manifest.archetypes.filter((a) => a.id !== first && a.id !== last && (!prefix || a.id.startsWith(prefix)));
    if (!pool.length) pool = manifest.archetypes.filter((a) => a.id !== first && a.id !== last);
    const forToken = (t: string) => pool.find((a) => a.background_token === t)?.id ?? null;
    const body = seq.map((_, i) => i).filter((i) => seq[i] === null);
    let best = 0, bestHits = -1;
    for (let off = 0; off < alt.length; off++) { const hits = body.filter((_, k) => forToken(alt[(off + k) % alt.length])).length; if (hits > bestHits) { bestHits = hits; best = off; } }
    body.forEach((i, k) => { seq[i] = forToken(alt[(best + k) % alt.length]); });
  }
  // explicit order stated by the look book ("Slide 3: the number on green"): written positions beat the generic rotation
  for (const pb of positionalBackgrounds(spec)) {
    const tok = spec.colors.find((c) => c.hex.toUpperCase() === pb.hex.toUpperCase())?.token; if (!tok) continue;
    for (let idx = pb.from; idx <= pb.to; idx++) {
      if (idx < 1 || idx > n || (idx === 1 && first) || (idx === n && last)) continue; // the cover and closer rules own those positions
      const cands = manifest.archetypes.filter((a) => a.background_token === tok && a.id !== first && a.id !== last);
      const insideIds = new Set(byPage(inside)), pick = cands.find((a) => insideIds.has(a.id)) ?? cands[0];
      if (pick) seq[idx - 1] = pick.id;
    }
  }
  return seq;
}

/** Slides whose background the look book states by position (from the guideline register). */
export function positionalBackgrounds(spec: StyleSpec): { from: number; to: number; hex: string; name: string; statement: string }[] {
  return (spec.guidelines ?? []).filter((g) => g.enabled && g.check?.type === "slide_role").flatMap((g) => {
    const P = g.check!.params as any, r = (P.requires ?? []).find((x: any) => x.kind === "background"); if (!r?.hex) return [];
    return [{ from: Number(P.from), to: Number(P.to), hex: String(r.hex), name: String(r.text ?? ""), statement: g.statement }];
  });
}

/** Requirements derived from machine-form rules, stated in plain words in the (variable) request. */
export function requirementsText(spec: StyleSpec, n: number, manifest?: KitManifest, single?: Single | null): string {
  const brief = spec.brief?.trim() ? `Brand brief from the admin (what this brand posts, its topics, language and tone; follow it): ${spec.brief.trim()}\n` : "";
  if (single) return brief + singleRequirements(single, manifest, wordCap(spec));
  const out: string[] = brief ? [brief.trim()] : [];
  if (manifest) { const seq = planSequence(spec, manifest, n); if (seq.every(Boolean)) out.push(`Use exactly this archetype for each slide: ${seq.map((a, i) => `${i + 1}=${a}`).join(", ")}.`); else if (seq.some(Boolean)) out.push(`Fixed archetypes: ${seq.map((a, i) => (a ? `slide ${i + 1}=${a}` : null)).filter(Boolean).join(", ")}; choose the others.`); }
  for (const pb of positionalBackgrounds(spec)) out.push(`Slide order from the look book: ${pb.statement}. ${pb.from === pb.to ? `Slide ${pb.from}` : `Slides ${pb.from} to ${pb.to}`} must use a template on ${pb.name}.`);
  for (const r of [...spec.sequencing, ...spec.rules.filter((x) => x.enabled)]) {
    const m = r.machine, prm = (m?.params ?? {}) as any;
    if (m?.type === "position_archetype") out.push(`Slide ${prm.position === "first" ? 1 : n} must use archetype "${prm.archetype_id}".`);
    if (m?.type === "alternate_background") out.push(`Between the first and last slides, backgrounds must rotate in this order: ${(prm.tokens ?? []).join(" → ")} (choose archetypes by their background accordingly).`);
  }
  return out.join("\n") || "None beyond the brand rules.";
}

export function userMessage(topic: string, n: number, lang: Lang, spec: StyleSpec, manifest?: KitManifest, formatId?: string): string {
  const single = singleOf(spec, formatId);
  if (single) return `Topic: ${topic}\nThis is a SINGLE POST (1 slide), format: ${single.format.id} (${single.format.name}: ${single.format.description}). Return format = "${single.format.id}" and exactly one slide using archetype "${single.archetype}".\nLanguage: ${LANGUAGES[lang]}\nRequirements:\n${singleRequirements(single, manifest, wordCap(spec))}`;
  const f = formatId ? spec.formats.find((x) => x.id === formatId) : undefined;
  return `Topic: ${topic}\nNumber of slides N: ${n}\nLanguage: ${LANGUAGES[lang]}${f ? `\nUse this carousel format: ${f.id} (${f.name}: ${f.description})` : ""}\nRequirements:\n${requirementsText(spec, n, manifest)}`;
}

export const ResearchSchema = z.object({
  facts: z.array(z.object({ claim: z.string(), source: z.string().nullish().transform((v) => v ?? undefined), date: z.string().nullish().transform((v) => v ?? undefined) })),
  not_found: z.array(z.string()).nullish().transform((v) => v ?? undefined),
});
export type Facts = z.infer<typeof ResearchSchema>;

/** What the copy may state as fact: gathered from live web search before any slide is written (the writing model has no way to know recent or specific facts). */
export async function researchTopic(topic: string, lang: Lang, carouselId: number): Promise<Facts | null> {
  for (let i = 0; i < 3; i++) { const f = await researchOnce(topic, lang, carouselId, i); if (f) return f; }
  return null;
}

async function researchOnce(topic: string, lang: Lang, carouselId: number, attempt: number): Promise<Facts | null> {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const { data } = await llmCall({
      stage: "carousel.research", tier: "fact_check", web: true, timeoutMs: 90000, maxOutTokens: 4000, carouselId,
      system: `You are a fact researcher for a social media carousel. Today is ${today}. Use web search to find the facts needed to cover the topic accurately and specifically. Return ONLY JSON: {"facts":[{"claim","source","date"}],"not_found":[...]}.
- Every claim must be supported by a search result you actually read; "source" is that page's site or URL, "date" the date it states (e.g. a release date, a figure's year).
- Be specific and exact: names, titles, dates, numbers, places. Prefer official sources and reputable outlets. Where sources disagree, give the most authoritative one and say so in the claim.
- Do NOT use memory for facts that can change or that you are unsure of. If something the topic asks for cannot be confirmed (for example a list that cannot be verified), put it in not_found instead of guessing.
- The topic's own conditions are hard requirements: a month and year ("December 2026"), a place, a count ("5"), a measure ("biggest"). Only include an item if a source confirms it meets them (for a release month: its official or widely reported release date falls inside that month and year; say which country the date is for). List items that fail or cannot be confirmed in not_found, never in facts. If fewer items qualify than the topic asks for, say so in not_found.
- 8 to 20 short claims, plain English, no opinions.`,
      user: `Topic: ${topic}
The carousel will be written in ${LANGUAGES[lang]}; research in English.${attempt ? "\nA previous search attempt returned nothing usable: search with several differently worded queries (exact titles, official announcements, release calendars, news) before giving up." : ""}`,
      schema: ResearchSchema,
    });
    return data.facts.length ? data : null;
  } catch (e) { console.error("[research] failed:", (e as Error).message); return null; }
}

const verdict = (v: string): "supported" | "unsupported" | "wrong" => (/wrong|false|incorrect|contradict|inaccurate/i.test(v) ? "wrong" : /^(supported|confirmed|true|correct|verified|accurate)/i.test(v.trim()) ? "supported" : "unsupported"); // anything unclear counts against the claim
export const CheckSchema = z.object({ claims: z.array(z.object({ idx: z.coerce.number().int().default(0), claim: z.string(), status: z.string().transform(verdict), correction: z.string().nullish().transform((v) => v ?? undefined), source: z.string().nullish().transform((v) => v ?? undefined) })) });

/** An independent check of the FINISHED copy against the live web: every factual claim, and every condition the topic itself sets (a month, a year, a place, a count). */
export async function factCheck(topic: string, copy: CopyData, facts: Facts | null, carouselId: number, withCaptions = true): Promise<z.infer<typeof CheckSchema>["claims"] | null> {
  const today = new Date().toISOString().slice(0, 10);
  const text = [...copy.slides.map((s) => `SLIDE ${s.idx}: ${JSON.stringify(s.slots)}`), ...(withCaptions ? [`CAPTION instagram (idx 0): ${copy.captions.instagram.text}`, `CAPTION linkedin (idx 0): ${copy.captions.linkedin.text}`] : [])].join("\n");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data } = await llmCall({
        stage: "carousel.factcheck", tier: "fact_check", web: true, timeoutMs: 120000, maxOutTokens: 5000, carouselId,
        system: `You are a strict fact-checker. Today is ${today}. Use web search. A carousel was written for a topic; check EVERYTHING in it that can be true or false: names, titles, dates, numbers, places, who stars in or made what, rankings, and the claims implied by wording.
Also check the topic's own conditions: if the topic says "December 2026", every item must really release/occur in December 2026 (not another month or year, not a rumour); the count must be right; for a superlative ("biggest", "top", "best"), an item is supported if credible sources list or describe it that way (do not demand an exact ranking), and unsupported only if nothing credible does.
Return ONLY JSON {"claims":[{"idx","claim","status","correction","source"}]}. idx is the slide number (0 for captions). status: "supported" (confirmed by a source you read), "unsupported" (you could not confirm it), "wrong" (a source contradicts it or it breaks the topic's conditions). Give "correction" (the right fact) and "source" for every non-supported claim. List supported claims briefly too. Do not flag opinions, hype or style, only facts. Never guess: if you cannot find a source, the claim is "unsupported".`,
        user: `Topic: ${topic}\n\nResearch notes the writer used:\n${factsText(facts)}\n\nCarousel text to check:\n${text}`,
        schema: CheckSchema,
      });
      return data.claims;
    } catch (e) { console.error("[factcheck] failed:", (e as Error).message); }
  }
  return null;
}

export const factsText = (f: Facts | null): string => f
  ? `VERIFIED FACTS (web research, ${new Date().toISOString().slice(0, 10)}). Every factual statement on any slide or in any caption (names, titles, dates, numbers, places, rankings) must come from this list, restated exactly. Add nothing factual from memory.
${f.facts.map((x, i) => `${i + 1}. ${x.claim}${x.date ? ` [${x.date}]` : ""}${x.source ? ` (source: ${x.source})` : ""}`).join("\n")}${f.not_found?.length ? `\nCOULD NOT BE VERIFIED (do not state these): ${f.not_found.join("; ")}` : ""}`
  : `NO VERIFIED FACTS were found for this topic. Write only generally true, timeless statements; do not name specific titles, dates, figures or events. Say in sources_note that specifics were not verified.`;

export async function generateCopy(opts: { spec: StyleSpec; manifest: KitManifest; topic: string; n: number; lang: Lang; carouselId: number; format?: string; facts?: Facts | null }) {
  const single = singleOf(opts.spec, opts.format), { system } = await buildSystem(opts.spec, opts.manifest, "copy.md", single);
  return llmCall({
    stage: "carousel.copy", tier: "text_strong", system, user: `${userMessage(opts.topic, opts.n, opts.lang, opts.spec, opts.manifest, opts.format)}\n\n${factsText(opts.facts ?? null)}`,
    schema: CopySchema, carouselId: opts.carouselId, maxOutTokens: 8000, thinking: 2500, timeoutMs: 120000,
  });
}

/**
 * Cost before generating = copy call + cover director + cover judge (+ an allowance for one repair), from token counts
 * (chars/3.6 + overhead) and the live price of the configured models. Deliberately a slight over-estimate.
 */
export async function estimateCost(spec: StyleSpec, manifest: KitManifest, topic: string, n: number, lang: Lang, formatId?: string) {
  const single = singleOf(spec, formatId); if (single) n = 1;
  const { system } = await buildSystem(spec, manifest, "copy.md", single);
  const inTok = Math.ceil((system.length + userMessage(topic || "x".repeat(40), n, lang, spec, manifest).length) / 3.6) + 200;
  const slideOut = n * (lang === "hi" ? 190 : 130) + 450;
  const price = (tier: "text_strong" | "vision_cheap") => { const m = modelsFor(tier); return getPricing()[m.gemini] ?? { in: 1.25, out: 10 }; };
  const strong = price("text_strong"), judge = price("vision_cheap");
  const copy = (inTok * strong.in + (slideOut + 2500) * strong.out) / 1e6;
  const cover = single ? 0 : ((inTok + n * 60) * strong.in + (4 * 120 + 1500) * strong.out) / 1e6; // the cover director only runs on carousels
  const pick = single ? 0 : (3000 * judge.in + 800 * judge.out) / 1e6;
  const repair = 0.8 * ((inTok * 0.6) * strong.in + 2000 * strong.out) / 1e6; // measured: one repair fired on every e2e carousel, so budget for it
  const usd = copy + cover + pick + repair;
  return { inTokens: inTok, outTokens: slideOut + 2500, usd, inr: toInr(usd), model: modelsFor("text_strong").openrouter, parts: { copy: toInr(copy), cover: toInr(cover + pick), repair_allowance: toInr(repair) } };
}

export const slideSchemaText = (manifest: KitManifest, archetype: string) => manifest.archetypes.find((a) => a.id === archetype)?.slots.map((s) => `${s.name}(${s.kind}) ≤${s.max_words} words / ≤${s.max_chars} chars${s.optional ? " optional" : ""}`).join("; ") ?? "";
export type { SlideCopy, CopyData };

/**
 * The slide plan is a rule of the look book, not a suggestion to the model: wherever code can decide the template of a
 * slide, it does. The model's text is kept when the two templates take the same slots (e.g. the white and black variants
 * of the same inside slide); otherwise the slide is left for the validator to flag and the repair call to rewrite.
 */
export function applyPlan<T extends { idx: number; archetype: string }>(slides: T[], spec: StyleSpec, manifest: KitManifest): number {
  const seq = planSequence(spec, manifest, slides.length), names = (id: string) => (manifest.archetypes.find((a) => a.id === id)?.slots.map((x) => x.name).sort().join("|") ?? "");
  let changed = 0;
  [...slides].sort((a, b) => a.idx - b.idx).forEach((sl, i) => { const want = seq[i]; if (want && sl.archetype !== want && names(want) === names(sl.archetype)) { sl.archetype = want; changed++; } });
  return changed;
}

/** Slide counters are facts, not copy: whatever the model wrote ("3/5" on slide 2), the number is set in code. */
export function fixCounters(slides: { idx: number; archetype: string; slots: Record<string, string>; overrides?: Record<string, Record<string, string>> }[], manifest: KitManifest): number {
  const n = slides.length; let fixed = 0;
  const fix = (v: string, idx: number) => { const m = /(\d+)(\s*(?:\/|of|OF|Of|\|)\s*)(\d+)/.exec(v); return m ? v.replace(m[0], `${idx}${m[2]}${n}`) : `${idx}/${n}`; };
  for (const s of slides) {
    const a = manifest.archetypes.find((x) => x.id === s.archetype); if (!a) continue;
    for (const sl of a.slots) if (sl.kind === "counter" || /(^|[-_])(slide[-_]?)?(count|counter|number)$/i.test(sl.name) && /count/i.test(sl.name)) {
      for (const bag of [s.slots, ...Object.values(s.overrides ?? {})]) if (bag[sl.name] !== undefined) { const nv = fix(bag[sl.name], s.idx); if (nv !== bag[sl.name]) { bag[sl.name] = nv; fixed++; } }
    }
  }
  return fixed;
}


// ---- single posts (the look book's one-slide formats, e.g. a quiz) ----
export type Single = { format: StyleSpec["formats"][number]; archetype: string };
/** The one-slide format and the template drawn on the look book page it comes from. */
export function singleOf(spec: StyleSpec, formatId?: string | null): Single | null {
  const f = formatId ? (spec.formats ?? []).find((x) => x.id === formatId && x.kind === "single") : undefined; if (!f) return null;
  const a = spec.archetypes.find((x) => f.page && x.source_page === f.page); return a ? { format: f, archetype: a.id } : null;
}
/** Guidelines that only make sense across a carousel's slides (roles by position, rotation, "show the maths", slide counter). */
export function carouselOnly(g: StyleSpec["guidelines"][number]): boolean {
  const t = g.check?.type ?? "";
  return ["slide_role", "alternate_background", "position_archetype", "show_the_maths"].includes(t) || (t === "furniture_present" && /count/i.test(JSON.stringify(g.check?.params ?? {}) + g.statement));
}
function singleRequirements(single: Single, manifest?: KitManifest, cap?: number): string {
  const a = manifest?.archetypes.find((x) => x.id === single.archetype);
  const opts = a?.slots.filter((s) => /option|choice|answer/i.test(s.name)) ?? [];
  return [
    `One slide only, archetype "${single.archetype}". Fill every slot that is not optional. No cover, no closing slide, no "swipe", no slide counter.`,
    opts.length >= 3
      ? `This is a quiz. The headline/question must create curiosity: a concrete, specific question the reader wants to answer. Write exactly ${opts.length} answer options (${opts.map((s) => s.name).join(", ")}): one correct, the others plausible and close enough to tempt. NEVER reveal which is correct on the slide or in the caption; the caption invites the answer in the comments and says the answer comes next day: it must not state, hint at or work out the answer, and must not show the result of the calculation.${cap ? ` Total words on the slide (question + every option + any other text) must be at most ${cap}: keep the question under ${Math.max(6, cap - opts.length * 4 - 4)} words and every option at most 4 words.` : ""}`
      : `Make the post stand on its own: one clear idea, in the brand's voice.`,
    `Captions: for both platforms, written for a single post (no "swipe", no "slide 3").`,
  ].join("\n");
}

const wordCap = (spec: StyleSpec): number | undefined => { const v = [...spec.sequencing, ...spec.rules.filter((r) => r.enabled)].map((r) => r.machine).filter((m): m is { type: string; params: any } => !!m && m.type === "max_words_per_slide").map((m) => Number(m.params.max)).filter(Boolean); return v.length ? Math.min(...v) : undefined; };
