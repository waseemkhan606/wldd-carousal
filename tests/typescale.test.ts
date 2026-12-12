import { describe, it, expect } from "vitest";
import { applyTypeScale, type TypeScale } from "../lib/ingest/typescale";
import type { StyleSpec } from "../lib/ingest/spec";

const spec = { fonts: [{ role: "display", family: "X" }] } as unknown as StyleSpec;
const ts: TypeScale = { roles: {}, byArchetype: { a: { headline: { px: 128, weight: 900, lineHeight: 1.02, upper: false, tracked: false, fontRole: "display", kind: "headline" } } } };

describe("type scale", () => {
  it("writes measured size, weight, line-height and font into the slot, overriding the model's approximation", () => {
    const html = `<div class="slide"><h1 data-slot="headline" data-max-size="100" style="font-size:100px;color:red"></h1></div>`;
    const r = applyTypeScale({ css: "", archetypes: [{ id: "a", html } as any] }, ts, spec);
    const out = r.kit.archetypes[0].html;
    expect(out).toContain("font-size:128px");
    expect(out).toContain('data-max-size="128"');
    expect(out).toContain("font-weight:900");
    expect(out).toContain("line-height:1.02");
    expect(out).toContain("color:red");
  });
  it("is idempotent and skips owner-edited templates", () => {
    const html = `<div data-slot="headline" style="font-size:90px"></div>`;
    const kit = { css: "", archetypes: [{ id: "a", html } as any] };
    const once = applyTypeScale(kit, ts, spec).kit;
    expect(applyTypeScale(once, ts, spec).kit.archetypes[0].html).toBe(once.archetypes[0].html);
    expect(applyTypeScale(kit, ts, spec, new Set(["a"])).kit.archetypes[0].html).toBe(html);
  });
});
