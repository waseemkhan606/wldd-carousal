import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { StyleSpec } from "../lib/ingest/spec";
import { selectTemplates, OptionsSchema } from "../lib/ingest/options";
import { requirementsText } from "../lib/generate/plan";

const spec = StyleSpec.parse(JSON.parse(fs.readFileSync(path.join(process.cwd(), "brands/microlearningmastery/spec.json"), "utf8")));
const ids = spec.archetypes.map((a) => a.id);

describe("choosing templates from the look book", () => {
  it("keeps exactly the chosen templates and the formats they can still carry", () => {
    const r = selectTemplates(spec, ids);
    expect(r.spec.archetypes.map((a) => a.id)).toEqual(ids); expect(r.dropped).toEqual([]); expect(r.problems).toEqual([]);
    expect(r.spec.formats.length).toBe(spec.formats.length);
  });
  it("a carousel needs its cover and inside template: without them only single posts remain, and the admin is told", () => {
    const single = spec.archetypes.find((a) => spec.formats.some((f) => f.kind === "single" && f.page === a.source_page))!;
    const r = selectTemplates(spec, [single.id]);
    expect(r.spec.archetypes.map((a) => a.id)).toEqual([single.id]);
    expect(r.spec.formats.every((f) => f.kind === "single" && f.page === single.source_page)).toBe(true);
    expect(r.problems.join()).toMatch(/cover and the inside/);
  });
  it("refuses an unknown or empty choice and never mutates the original", () => {
    expect(() => selectTemplates(spec, ["nope"])).toThrow(/Unknown/); expect(() => selectTemplates(spec, [])).toThrow(/at least one/);
    selectTemplates(spec, [ids[0]]); expect(spec.archetypes.length).toBe(ids.length);
  });
  it("accepts a model answer with missing fields", () => {
    expect(OptionsSchema.parse({ post_types: [{ name: "Quiz", kind: "weird", options: [{ archetype: "a" }] }] }).post_types[0]).toMatchObject({ kind: "carousel", options: [{ archetype: "a", recommended: false }] });
    expect(OptionsSchema.parse({ post_types: [], not_in_lookbook: null }).not_in_lookbook).toEqual([]);
  });
  it("the admin's brief reaches the copy writer", () => {
    expect(requirementsText({ ...spec, brief: "Weekly quiz posts about money, Hinglish." }, 5)).toMatch(/Brand brief from the admin.*Weekly quiz posts about money/);
    expect(requirementsText({ ...spec, brief: undefined }, 5)).not.toMatch(/Brand brief/);
  });
});
