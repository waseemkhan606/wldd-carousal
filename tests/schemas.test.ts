import { describe, it, expect } from "vitest";
import { z } from "zod";
import { SlideSchema, CopySchema, RepairSchema, CheckSchema, ResearchSchema } from "../lib/generate/plan";
import { OptionsSchema } from "../lib/ingest/options";

// The router turns every schema into a JSON Schema for the model; a schema that cannot be converted fails every generation.
describe("model output schemas convert to JSON Schema the way the router does it", () => {
  for (const [name, schema] of Object.entries({ SlideSchema, CopySchema, RepairSchema, CheckSchema, ResearchSchema, OptionsSchema }))
    it(name, () => { expect(() => z.toJSONSchema(schema as z.ZodTypeAny, { io: "input", unrepresentable: "any" })).not.toThrow(); });
  it("an image brief may be null or missing", () => {
    expect(SlideSchema.parse({ idx: 1, archetype: "a", slots: {}, image: null }).image).toBeUndefined();
    expect(SlideSchema.parse({ idx: 1, archetype: "a", slots: {}, image: { brief: "p" } }).image).toEqual({ brief: "p" });
  });
  it("fact verdicts are normalised and unclear ones count against the claim", () => {
    const r = CheckSchema.parse({ claims: [{ idx: "2", claim: "c", status: "Confirmed" }, { claim: "d", status: "maybe" }, { idx: 1, claim: "e", status: "Incorrect", source: null }] }).claims;
    expect(r.map((c) => c.status)).toEqual(["supported", "unsupported", "wrong"]);
    expect(r[0].idx).toBe(2);
  });
});
