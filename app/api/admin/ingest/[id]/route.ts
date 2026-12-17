import { NextResponse, type NextRequest } from "next/server";
import { readOptions } from "@/lib/ingest/options";
import { getLookbook } from "@/lib/db/repo";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";

/** The proposed options for a look book that has been read: post types from the brief, with the templates that can carry each. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id), lb = getLookbook(id);
  if (!lb) return err("Look book not found", 404);
  const o = await readOptions(id);
  return o ? NextResponse.json({ ...o, brandId: lb.brand_id, status: lb.status }) : err("No options yet: read the look book first.", 404);
}
