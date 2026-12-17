import { type NextRequest } from "next/server";
import path from "node:path";
import { getLookbook } from "@/lib/db/repo";
import { renderForVision } from "@/lib/ingest/spec";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";

/** One page of the look book as an image, so the admin can see what each template option is drawn from. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params, lb = getLookbook(Number(id)), page = Number(n);
  if (!lb || !Number.isInteger(page) || page < 1 || page > 500) return err("Not found", 404);
  try { const [png] = await renderForVision(lb.source_path, [page], path.join(path.dirname(lb.source_path), "vision"), 700); return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" } }); }
  catch (e) { return err(e, 404); }
}
