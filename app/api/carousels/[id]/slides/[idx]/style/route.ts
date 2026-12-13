import { NextResponse, type NextRequest } from "next/server";
import { setSlideStyle } from "@/lib/generate/pipeline";
import { getCarousel } from "@/lib/db/carousels";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Set or reset the typography of one text box: {slot, style: {font?,size?,align?,color?,weight?,italic?,upper?,spacing?,lineHeight?,dx?,dy?} | null}. Free: re-rendered in code. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; idx: string }> }) {
  const { id, idx } = await params;
  if (!getCarousel(Number(id))) return err("Carousel not found", 404);
  const b = await req.json().catch(() => ({}));
  if (typeof b.slot !== "string" || !b.slot) return err("slot is required");
  try { return NextResponse.json(await setSlideStyle(Number(id), Number(idx), b.slot, b.style === null ? null : b.style ?? {})); } catch (e) { return err(e); }
}
