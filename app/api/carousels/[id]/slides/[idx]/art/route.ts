import { NextResponse, type NextRequest } from "next/server";
import { setSlideArt } from "@/lib/generate/pipeline";
import { getCarousel } from "@/lib/db/carousels";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

/** POST {note?}: draw this slide's topic illustration again (one model call). DELETE: take the illustration away. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; idx: string }> }) {
  const { id, idx } = await params;
  if (!getCarousel(Number(id))) return err("Carousel not found", 404);
  const b = await req.json().catch(() => ({}));
  try { return NextResponse.json(await setSlideArt(Number(id), Number(idx), { redraw: true, note: typeof b.note === "string" ? b.note : undefined })); } catch (e) { return err(e); }
}
export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string; idx: string }> }) {
  const { id, idx } = await params;
  if (!getCarousel(Number(id))) return err("Carousel not found", 404);
  try { return NextResponse.json(await setSlideArt(Number(id), Number(idx), { remove: true })); } catch (e) { return err(e); }
}
