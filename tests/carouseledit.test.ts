import { describe, it, expect } from "vitest";
import { diffCopy } from "../lib/generate/pipeline";

const copy = (a: string, cap = "c") => ({ slides: [{ idx: 1, archetype: "x", slots: { h: "one" } }, { idx: 2, archetype: "x", slots: { h: a } }], captions: { instagram: { text: cap, hashtags: [] }, linkedin: { text: cap, hashtags: [] } } }) as any;

describe("carousel instruction edits: what changed", () => {
  it("finds only the slides whose content changed", () => { expect(diffCopy(copy("two"), copy("TWO"))).toEqual({ slides: [2], captions: false }); });
  it("reports nothing when nothing changed", () => { expect(diffCopy(copy("two"), copy("two"))).toEqual({ slides: [], captions: false }); });
  it("notices a caption-only change", () => { expect(diffCopy(copy("two"), copy("two", "new"))).toEqual({ slides: [], captions: true }); });
});
