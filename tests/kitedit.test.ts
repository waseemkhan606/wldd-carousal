import { describe, it, expect } from "vitest";
import { preservedProblems } from "../lib/ingest/kitedit";

const kit = (html: string) => ({ css: "", archetypes: [{ id: "a", html }] }) as any;
const before = kit('<div class="slide" data-exact="1"><img src="../assets/plate-a.png" alt=""><div data-slot="headline"></div></div>');

describe("instruction edits keep the artwork and the exact layout", () => {
  it("accepts a change that keeps both", () => {
    expect(preservedProblems(before, kit('<div class="slide" data-exact="1" style="x"><img src="../assets/plate-a.png" alt=""><div data-slot="headline" style="font-size:90px"></div></div>'))).toEqual([]);
  });
  it("rejects a change that drops the plate image", () => {
    expect(preservedProblems(before, kit('<div class="slide" data-exact="1"><div data-slot="headline"></div></div>'))[0]).toMatch(/plate-a\.png was removed/);
  });
  it("rejects a change that drops data-exact", () => {
    expect(preservedProblems(before, kit('<div class="slide"><img src="../assets/plate-a.png" alt=""><div data-slot="headline"></div></div>'))[0]).toMatch(/data-exact/);
  });
  it("does not require anything of a template that had neither", () => {
    expect(preservedProblems(kit('<div class="slide"><div data-slot="h"></div></div>'), kit('<div class="slide"><div data-slot="h" style="x"></div></div>'))).toEqual([]);
  });
});
