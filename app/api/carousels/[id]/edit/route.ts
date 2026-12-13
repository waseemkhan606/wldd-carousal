import { NextResponse, type NextRequest } from "next/server";
import { editCarousel, undoCarouselEdit, carouselEditHistory } from "@/lib/generate/pipeline";
import { getCarousel } from "@/lib/db/carousels";
import { sse, err } from "@/lib/api";
export const dynamic = "force-dynamic";
export const maxDuration = 600;
type P = { params: Promise<{ id: string }> };

/** The changes made to this carousel by instruction, and whether the last one can be undone. */
export async function GET(_: NextRequest, { params }: P) {
  const id = Number((await params).id);
  if (!getCarousel(id)) return err("Carousel not found", 404);
  try { return NextResponse.json(await carouselEditHistory(id)); } catch (e) { return err(e, 500); }
}

/** Change a finished carousel by instruction ({instruction, slides?: number[]}) or undo the last change ({undo: true}). Streams progress. */
export async function POST(req: NextRequest, { params }: P) {
  const id = Number((await params).id), b = await req.json().catch(() => ({}));
  if (!getCarousel(id)) return err("Carousel not found", 404);
  if (b.undo) return sse(async (send) => undoCarouselEdit(id, (stage, detail) => send("progress", { stage, detail })));
  if (typeof b.instruction !== "string" || b.instruction.trim().length < 4) return err("Write what should change.");
  const slides = Array.isArray(b.slides) ? b.slides.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : undefined;
  return sse(async (send) => editCarousel(id, { instruction: b.instruction, slides }, (stage, detail) => send("progress", { stage, detail })));
}
