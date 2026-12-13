import { describe, it, expect } from "vitest";
import { svgShapes } from "@/lib/ingest/svgshapes";
import { collapseEchoes } from "@/lib/ingest/geometry";
import { toBlocks } from "@/lib/ingest/skeleton";

const W = (text: string, x: number, y: number, w = 100, h = 100) => ({ text, x, y, w, h });
const line = (text: string, x: number, y: number, w: number, h: number, px: number, extra: any = {}) => ({ text, x, y, w, h, estFontPx: px, font: "Anton", color: "#111111", align: "left" as const, ...extra });

describe("svgShapes: slides placed through <use> / <g transform>", () => {
  const svg = `<svg><defs><g id="slide"><path fill="rgb(100%, 0%, 0%)" d="M 0 0 L 220 0 L 220 277 L 0 277 Z"/></g></defs>
    <use xlink:href="#slide" transform="matrix(1, 0, 0, 1, 295, 171)"/>
    <g transform="translate(10, 20)"><path fill="rgb(0%, 0%, 100%)" d="M 0 0 L 50 0 L 50 40 L 0 40 Z"/></g></svg>`;
  it("puts a reused group at its real page position, not at its local origin", () => {
    const s = svgShapes(svg), big = s.find((x) => x.w > 200)!;
    expect([Math.round(big.x), Math.round(big.y), Math.round(big.w), Math.round(big.h)]).toEqual([295, 171, 220, 277]);
    expect(big.fill).toBe("#FF0000");
  });
  it("applies nested translate transforms", () => { const t = svgShapes(svg).find((x) => x.w < 60)!; expect([t.x, t.y]).toEqual([10, 20]); expect(t.fill).toBe("#0000FF"); });
  it("reports each glyph's origin and paint, so layered text can be read", () => {
    const g: any[] = []; svgShapes(`<svg><defs><g id="glyph-0-0"><path d="M 0 0 L 5 0"/></g></defs><g fill="rgb(100%, 0%, 0%)"><use xlink:href="#glyph-0-0" x="12" y="34"/></g></svg>`, g);
    expect(g).toEqual([{ x: 12, y: 34, fill: "#FF0000", top: 34, bottom: 34 }]);
  });
});

describe("collapseEchoes: outlined / shadowed type is several copies of the same text", () => {
  it("keeps one copy of each word and rebuilds the rows from what is left", () => {
    // copy 1 (underneath) reads "BIJLI SOORAJ" as one line, copy 2 (on top, shifted) splits it into two lines
    const a1 = W("BIJLI", 50, 200, 200, 160), a2 = W("SOORAJ", 280, 200, 300, 160), b1 = W("BIJLI", 56, 210, 200, 160), b2 = W("SOORAJ", 286, 210, 300, 160);
    const words = [a1, a2, b1, b2], lines = [{ box: { x: 50, y: 200, w: 530, h: 160 }, words: [a1, a2] }, { box: { x: 56, y: 210, w: 200, h: 160 }, words: [b1] }, { box: { x: 286, y: 210, w: 300, h: 160 }, words: [b2] }];
    collapseEchoes(words as any, lines as any);
    expect(words.map((w) => w.text)).toEqual(["BIJLI", "SOORAJ"]);
    expect(lines).toHaveLength(1); expect(lines[0].words.map((w) => w.text)).toEqual(["BIJLI", "SOORAJ"]);
  });
  it("leaves ordinary text alone, including a repeated word in different places", () => {
    const x = W("GUNA", 50, 100, 120, 40), y = W("GUNA", 50, 400, 120, 40);
    const words = [x, y], lines = [{ box: { x: 50, y: 100, w: 120, h: 40 }, words: [x] }, { box: { x: 50, y: 400, w: 120, h: 40 }, words: [y] }];
    collapseEchoes(words as any, lines as any);
    expect(words).toHaveLength(2); expect(lines).toHaveLength(2);
  });
});

describe("toBlocks with shapes", () => {
  const boxes = [{ x: 50, y: 700, w: 460, h: 200, fill: "#FFFFFF" }, { x: 50, y: 920, w: 460, h: 200, fill: "#FFFFFF" }] as any[];
  const a = line("2 GUNA", 90, 740, 250, 140, 92), b = line("BARABAR", 90, 960, 315, 140, 92);
  it("never merges lines that sit in different boxes", () => { expect(toBlocks([a, b] as any, boxes).map((x) => x.text)).toEqual(["2 GUNA", "BARABAR"]); });
  it("still stacks lines of one paragraph", () => { const p1 = line("first line of copy", 90, 300, 600, 40, 30), p2 = line("second line of copy", 90, 345, 600, 40, 30); expect(toBlocks([p1, p2] as any, []).length).toBe(1); });
  it("stacks tall-boxed display lines whose boxes overlap (a 0.88 line-height headline)", () => { const h1 = line("BIJLI SOORAJ", 60, 181, 730, 189, 137), h2 = line("SE KITNI", 60, 281, 437, 189, 137); expect(toBlocks([h1, h2] as any, []).length).toBe(1); });
});
