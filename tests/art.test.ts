import { describe, it, expect } from "vitest";
import { sanitizeSvg } from "../lib/generate/art";

const ok = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/></radialGradient></defs><g><circle cx="5" cy="5" r="4" fill="url(#g)" stroke="#141414" stroke-width="2"/><path d="M0 0L5 5" stroke="#000"/><rect x="1" y="1" width="2" height="2" fill="#E4232B"/></g></svg>`;
describe("topic artwork is checked before it is drawn", () => {
  it("keeps plain vector shapes and re-wraps them at the template's size", () => {
    const s = sanitizeSvg(ok, 540, 520);
    expect(s).toContain('viewBox="0 0 540 520"'); expect(s).toContain("<radialGradient"); expect(s).toContain("<circle");
  });
  it.each([
    ["script", ok.replace("<g>", "<g><script>alert(1)</script>")],
    ["event handler", ok.replace("<circle ", '<circle onclick="x" ')],
    ["image", ok.replace("<g>", '<g><image href="https://x/y.png"/>')],
    ["text", ok.replace("<g>", "<g><text>hi</text>")],
    ["external url", ok.replace("url(#g)", "url(https://evil/x)")],
    ["foreignObject", ok.replace("<g>", "<g><foreignObject/>")],
    ["style", ok.replace("<g>", "<g><style>*{}</style>")],
    ["entity", ok.replace("<g>", "<g>&lt;")],
    ["not svg", "<div>hi</div>"],
    ["too empty", `<svg><circle r="1"/></svg>`],
    ["unbalanced", ok.replace("</g>", "")],
  ])("rejects %s", (_n, svg) => { expect(() => sanitizeSvg(svg, 100, 100)).toThrow(); });
});
