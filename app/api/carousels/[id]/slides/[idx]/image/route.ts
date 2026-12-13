import { NextResponse, type NextRequest } from "next/server";
import { setSlideImage } from "@/lib/generate/pipeline";
import { getCarousel } from "@/lib/db/carousels";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
type P = { params: Promise<{ id: string; idx: string }> };

const guard = async (params: P["params"]) => { const { id, idx } = await params; return getCarousel(Number(id)) ? { id: Number(id), idx: Number(idx) } : null; };

/** Upload the picture for a slide (multipart, field "file"). Re-renders that slide; free. */
export async function POST(req: NextRequest, { params }: P) {
  const g = await guard(params); if (!g) return err("Carousel not found", 404);
  const form = await req.formData().catch(() => null), f = form?.get("file");
  if (!f || typeof f === "string") return err("Choose an image file.");
  try { return NextResponse.json(await setSlideImage(g.id, g.idx, { bytes: Buffer.from(await (f as File).arrayBuffer()) })); } catch (e) { return err(e); }
}

/** Move or resize the picture: {box?: {x,y,w,h}, fit?: "cover"|"contain"}. */
export async function PATCH(req: NextRequest, { params }: P) {
  const g = await guard(params); if (!g) return err("Carousel not found", 404);
  const b = await req.json().catch(() => ({}));
  try { return NextResponse.json(await setSlideImage(g.id, g.idx, { box: b.box, fit: b.fit })); } catch (e) { return err(e); }
}

/** Take the picture off the slide (the slide goes back to waiting for one). */
export async function DELETE(_: NextRequest, { params }: P) {
  const g = await guard(params); if (!g) return err("Carousel not found", 404);
  try { return NextResponse.json(await setSlideImage(g.id, g.idx, { remove: true })); } catch (e) { return err(e); }
}
