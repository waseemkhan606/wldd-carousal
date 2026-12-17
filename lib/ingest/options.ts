// Template options: what the admin's brief asks for, matched to the templates this look book actually draws.
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { db } from "../db";
import { getLookbook } from "../db/repo";
import { llmCall } from "../llm/router";
import { StyleSpec } from "./spec";

export const OptionsSchema = z.object({
  post_types: z.array(z.object({
    name: z.string(), kind: z.enum(["carousel", "single"]).catch("carousel"), from_brief: z.string().default(""),
    options: z.array(z.object({
      archetype: z.string(), role: z.string().default(""), why: z.string().default(""), recommended: z.boolean().default(false),
    })).default([]),
  })).default([]),
  not_in_lookbook: z.array(z.string()).nullish().transform((v) => v ?? []),
});
export type Options = z.infer<typeof OptionsSchema>;
export type OptionsView = Options & { templates: { id: string; purpose: string; description: string; page: number | null; slots: string[] }[]; brief: string };

const SYSTEM = `You help an admin decide which templates to build from a brand's look book.
You get the admin's BRIEF (what posts and carousels the brand will make) and the look book's TEMPLATES (each one is a page of the look book, with its purpose and text slots).
Break the brief into the post types it asks for (e.g. "explainer carousel", "quiz post", "quote card"). For each, list the look book templates that can carry it, best first, with a one-sentence reason and role (cover, inside, closing, single).
Mark the best choice(s) recommended=true: a carousel needs a cover and an inside template; a single post needs one template.
Rules: use ONLY template ids from the list. Never invent a template. If the brief asks for something no template can carry, put it in not_in_lookbook (plainly worded) and do not force-fit a template to it.
Return ONLY JSON: {"post_types":[{"name","kind":"carousel"|"single","from_brief","options":[{"archetype","role","why","recommended"}]}],"not_in_lookbook":[...]}`;

const templatesOf = (spec: StyleSpec) => spec.archetypes.map((a) => ({ id: a.id, purpose: a.purpose, description: a.description, page: a.source_page ?? null, slots: a.slots.map((s) => `${s.name}:${s.kind}${s.optional ? "?" : ""}`) }));

/** Ask for options from the brief. If the model cannot answer, fall back to offering every template, none pre-chosen beyond the look book's own cover/inside. */
export async function proposeOptions(lookbookId: number, brief: string): Promise<Options> {
  const lb = getLookbook(lookbookId); if (!lb?.spec_json) throw new Error("Read the look book first.");
  const spec = StyleSpec.parse(JSON.parse(lb.spec_json)), ids = new Set(spec.archetypes.map((a) => a.id));
  let out: Options;
  try {
    const { data } = await llmCall({
      stage: "ingest.options", tier: "text_strong", system: SYSTEM, lookbookId, timeoutMs: 120000, maxOutTokens: 4000, schema: OptionsSchema,
      user: `BRIEF:\n${brief.trim() || "(no brief given: offer every template)"}\n\nTEMPLATES:\n${JSON.stringify(templatesOf(spec))}\n\nLook book formats: ${JSON.stringify((spec.formats ?? []).map((f) => ({ name: f.name, kind: f.kind, description: f.description })))}`,
    });
    out = { post_types: data.post_types.map((t) => ({ ...t, options: t.options.filter((o) => ids.has(o.archetype)) })).filter((t) => t.options.length), not_in_lookbook: data.not_in_lookbook };
  } catch {
    out = { post_types: [{ name: "Everything in the look book", kind: "carousel", from_brief: "The brief could not be matched automatically.", options: spec.archetypes.map((a) => ({ archetype: a.id, role: "", why: a.purpose, recommended: true })) }], not_in_lookbook: [] };
  }
  const dir = path.dirname(lb.source_path);
  await fs.writeFile(path.join(dir, "options.json"), JSON.stringify({ brief, ...out }, null, 1));
  return out;
}

export async function readOptions(lookbookId: number): Promise<OptionsView | null> {
  const lb = getLookbook(lookbookId); if (!lb?.spec_json) return null;
  const spec = StyleSpec.parse(JSON.parse(lb.spec_json));
  try { const j = JSON.parse(await fs.readFile(path.join(path.dirname(lb.source_path), "options.json"), "utf8")); return { ...OptionsSchema.parse(j), brief: String(j.brief ?? ""), templates: templatesOf(spec) }; }
  catch { return null; }
}

/**
 * Keep only the templates the admin chose. A single-post format survives if its template does; a carousel format survives if
 * the cover and the inside templates do (a carousel cannot be made without them). Nothing is added: the build stays exactly
 * as faithful to the look book as before, only smaller.
 */
export function selectTemplates(spec: StyleSpec, keep: string[]): { spec: StyleSpec; dropped: string[]; problems: string[] } {
  const ids = new Set(spec.archetypes.map((a) => a.id)), unknown = keep.filter((k) => !ids.has(k));
  if (unknown.length) throw new Error(`Unknown template(s): ${unknown.join(", ")}`);
  if (!keep.length) throw new Error("Choose at least one template.");
  const kept = spec.archetypes.filter((a) => keep.includes(a.id));
  const keptPages = new Set(kept.map((a) => a.source_page).filter(Boolean));
  const cover = spec.lookbook?.coverPage, inside = spec.lookbook?.insidePage;
  const carouselOk = (!cover || keptPages.has(cover)) && (!inside || keptPages.has(inside));
  const problems: string[] = [];
  const formats = (spec.formats ?? []).filter((f) => f.kind === "single" ? keptPages.has(f.page) : carouselOk);
  if (!carouselOk && (spec.formats ?? []).some((f) => f.kind === "carousel")) problems.push("Carousels need both the cover and the inside template; without them this brand will only make single posts.");
  const dropped = spec.archetypes.filter((a) => !keep.includes(a.id)).map((a) => a.id);
  return { spec: { ...spec, archetypes: kept, formats }, dropped, problems };
}

/** Save the chosen template set into the look book's spec (the build then makes only those). */
export async function applySelection(lookbookId: number, keep: string[]) {
  const lb = getLookbook(lookbookId); if (!lb?.spec_json) throw new Error("Read the look book first.");
  const dir = path.dirname(lb.source_path);
  try { await fs.access(path.join(dir, "spec.full.json")); } catch { await fs.writeFile(path.join(dir, "spec.full.json"), lb.spec_json); } // keep the complete spec so the choice can be changed
  const base = StyleSpec.parse(JSON.parse(await fs.readFile(path.join(dir, "spec.full.json"), "utf8")));
  const r = selectTemplates(base, keep);
  const text = JSON.stringify(r.spec);
  db().prepare("UPDATE lookbooks SET spec_json=?, status='spec_ready' WHERE id=?").run(text, lookbookId);
  await fs.writeFile(path.join(dir, "spec.json"), JSON.stringify(r.spec, null, 2));
  return { dropped: r.dropped, problems: r.problems, kept: r.spec.archetypes.map((a) => a.id) };
}
