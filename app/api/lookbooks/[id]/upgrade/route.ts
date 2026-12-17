import { NextResponse, type NextRequest } from "next/server";
import { upgradeLookbook } from "@/lib/ingest/guidelines";
import { err } from "@/lib/api";
import { managedGuard } from "@/lib/packages";
export const dynamic = "force-dynamic";
/** Re-read the look book PDF and rebuild its guideline register. Deterministic: no AI call, no cost. */
export async function POST(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id), mg = managedGuard(id); if (mg) return err(mg, 409);
  try { return NextResponse.json(await upgradeLookbook(id)); } catch (e) { return err(e); }
}
