import { describe, it, expect } from "vitest";
import { defaultBox, mergeImage } from "../lib/generate/images";
import { imagesPending } from "../lib/db/carousels";

const diag = (rects: { x: number; y: number; w: number; h: number }[]) => ({ slots: Object.fromEntries(rects.map((r, i) => [`s${i}`, { size: 20, overflow: false, textOk: true, rect: r }])) }) as any;
const margins = { top: 60, right: 60, bottom: 60, left: 60 };

describe("slides that need a picture", () => {
  it("a carousel waits only for slides that ask for a picture and have none", () => {
    expect(imagesPending({ slides: [{ idx: 1, archetype: "a", slots: {} }, { idx: 2, archetype: "a", slots: {}, image: { brief: "poster" } }, { idx: 3, archetype: "a", slots: {}, image: { brief: "x", file: "images/slide-3-1.jpg" } }] })).toEqual([2]);
    expect(imagesPending({ slides: [{ idx: 1, archetype: "a", slots: {} }] })).toEqual([]);
    expect(imagesPending(null)).toEqual([]);
  });
  it("keeps the supplied file when the model rewrites the slide", () => {
    const old = { image: { brief: "poster", file: "images/slide-2-1.jpg", box: { x: 1, y: 2, w: 300, h: 400 }, fit: "cover" as const } };
    expect(mergeImage(old, {} as any).image).toEqual(old.image);
    expect(mergeImage(old, { image: { brief: "new poster" } } as any).image).toEqual({ ...old.image, brief: "new poster" });
    expect(mergeImage(undefined, { image: { brief: "p" } } as any).image).toEqual({ brief: "p" });
  });
  it("puts the picture in the empty area, clear of the text, inside the slide, with its own proportions", () => {
    const b = defaultBox(diag([{ x: 60, y: 150, w: 900, h: 120 }, { x: 60, y: 1000, w: 900, h: 80 }]), margins, 2 / 3);
    expect(b.y).toBeGreaterThanOrEqual(270); expect(b.y + b.h).toBeLessThanOrEqual(1000);
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.w).toBeLessThanOrEqual(1080);
    expect(Math.abs(b.w / b.h - 2 / 3)).toBeLessThan(0.02);
  });
});
