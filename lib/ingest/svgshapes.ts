// Shapes from a poppler SVG with the document structure honoured: nested <g transform>, and <use href="#id"> of reusable groups
// (how PDFs place slides, strips and form XObjects). Flat regex reading puts those shapes at local coordinates (0,0), which hides
// every slide that is not on the page origin. Output coordinates are page points, like pdftotext's.
export type SvgShape = { x: number; y: number; w: number; h: number; fill?: string; stroke?: string; pts: [number, number][] };
type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (p: M, c: M): M => [p[0] * c[0] + p[2] * c[1], p[1] * c[0] + p[3] * c[1], p[0] * c[2] + p[2] * c[3], p[1] * c[2] + p[3] * c[3], p[0] * c[4] + p[2] * c[5] + p[4], p[1] * c[4] + p[3] * c[5] + p[5]];
const num = (s: string) => (s.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
function parseTransform(t: string | undefined): M {
  let m = I; if (!t) return m;
  for (const x of t.matchAll(/(matrix|translate|scale|rotate)\(([^)]*)\)/g)) {
    const v = num(x[2]); let c: M = I;
    if (x[1] === "matrix" && v.length >= 6) c = [v[0], v[1], v[2], v[3], v[4], v[5]];
    else if (x[1] === "translate") c = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (x[1] === "scale") c = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (x[1] === "rotate") { const a = ((v[0] ?? 0) * Math.PI) / 180; c = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]; }
    m = mul(m, c);
  }
  return m;
}
const attr = (a: string, n: string) => new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(a)?.[1];
const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
const paint = (a: string, name: string) => {
  const v = attr(a, name) ?? new RegExp(`(?:^|[;\\s"])${name}:\\s*([^;"]+)`).exec(a)?.[1];
  const m = v && /rgb\(\s*([\d.]+)%,\s*([\d.]+)%,\s*([\d.]+)%\)/.exec(v);
  return m ? hex((parseFloat(m[1]) / 100) * 255, (parseFloat(m[2]) / 100) * 255, (parseFloat(m[3]) / 100) * 255) : undefined;
};

type Node = { tag: string; attrs: string; kids: Node[]; id?: string };

export type SvgGlyph = { x: number; y: number; fill?: string; top?: number; bottom?: number }; // top/bottom: the glyph outline's vertical extent on the page (origin + path extent)
/** `glyphs`, when given, receives the origin and paint of every glyph drawn: text layers (outline, shadow, fill) each carry their own colour. */
export function svgShapes(svgText: string, glyphs?: SvgGlyph[]): SvgShape[] {
  const svg = svgText.replace(/xlink:href="data:[^"]*"/g, 'xlink:href="data:"').replace(/href="data:[^"]*"/g, 'href="data:"');
  const root: Node = { tag: "root", attrs: "", kids: [] }, stack: Node[] = [root], byId = new Map<string, Node>();
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g)) {
    const [, close, tag, attrs, self] = m;
    if (close) { if (stack.length > 1) stack.pop(); continue; }
    if (tag === "svg" || tag === "style" || tag === "title") continue;
    const node: Node = { tag, attrs, kids: [], id: attr(attrs, "id") };
    stack[stack.length - 1].kids.push(node); if (node.id && !/^glyph/.test(node.id)) byId.set(node.id, node);
    if (!self) stack.push(node);
  }
  // vertical extent of each glyph outline, relative to its origin (the baseline)
  const glyphY = new Map<string, [number, number]>();
  for (const m of svg.matchAll(/<(?:g|symbol)[^>]*\sid="(glyph[^"]+)"[^>]*>\s*<path[^>]*\sd="([^"]*)"/g)) { const v = num(m[2]); const ys: number[] = []; for (let i = 1; i < v.length; i += 2) ys.push(v[i]); if (ys.length) glyphY.set(m[1], [Math.min(...ys), Math.max(...ys)]); }
  const out: SvgShape[] = []; let budget = 300000;
  const skip = new Set(["defs", "clipPath", "mask", "filter", "symbol", "pattern", "linearGradient", "radialGradient", "style"]);
  const walk = (n: Node, m: M, depth: number, inherited: { fill?: string; stroke?: string }) => {
    if (budget-- <= 0 || depth > 12) return;
    if (skip.has(n.tag)) return;
    const own = { fill: paint(n.attrs, "fill") ?? inherited.fill, stroke: paint(n.attrs, "stroke") ?? inherited.stroke };
    if (n.tag === "path" || n.tag === "rect") {
      let pts: [number, number][] = [];
      if (n.tag === "path") { const d = attr(n.attrs, "d"); if (!d) return; const v = num(d); for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]); }
      else { const x = Number(attr(n.attrs, "x") ?? 0), y = Number(attr(n.attrs, "y") ?? 0), w = Number(attr(n.attrs, "width") ?? 0), h = Number(attr(n.attrs, "height") ?? 0); pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
      if (!pts.length) return;
      const T = parseTransform(attr(n.attrs, "transform")), M2 = mul(m, T);
      const tp = pts.map(([x, y]) => [M2[0] * x + M2[2] * y + M2[4], M2[1] * x + M2[3] * y + M2[5]] as [number, number]);
      const xs = tp.map((p) => p[0]), ys = tp.map((p) => p[1]);
      out.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), fill: own.fill, stroke: own.stroke, pts: tp });
      return;
    }
    const M2 = mul(m, parseTransform(attr(n.attrs, "transform")));
    if (n.tag === "use") {
      const ref = (attr(n.attrs, "xlink:href") ?? attr(n.attrs, "href"))?.replace(/^#/, ""); const t = ref ? byId.get(ref) : undefined;
      const M3 = mul(M2, [1, 0, 0, 1, Number(attr(n.attrs, "x") ?? 0), Number(attr(n.attrs, "y") ?? 0)]);
      if (glyphs && ref && /^glyph/.test(ref)) { const gy = Math.abs(M3[1]) + Math.abs(M3[2]) > 0.02 * Math.abs(M3[3] || 1) ? undefined : glyphY.get(ref); /* a turned glyph has no upright extent */ glyphs.push({ x: M3[4], y: M3[5], fill: own.fill, top: gy ? M3[5] + gy[0] * M3[3] : undefined, bottom: gy ? M3[5] + gy[1] * M3[3] : undefined }); }
      if (!t) return;
      if (t.tag === "g" || t.tag === "path" || t.tag === "rect" || t.tag === "use") { if (t.tag === "g") for (const k of t.kids) walk(k, mul(M3, parseTransform(attr(t.attrs, "transform"))), depth + 1, own); else walk(t, M3, depth + 1, own); }
      return;
    }
    for (const k of n.kids) walk(k, M2, depth + 1, own);
  };
  for (const k of root.kids) walk(k, I, 0, {});
  return out.filter((s) => isFinite(s.x) && isFinite(s.w));
}
