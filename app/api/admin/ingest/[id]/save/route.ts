import { NextResponse, type NextRequest } from "next/server";
import { writePackage } from "@/lib/packagewrite";
import { syncPackages } from "@/lib/packages";
import { getLookbook, getBrand } from "@/lib/db/repo";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";

/** Admin step 3: write the finished brand into brands/<slug>/ so it can be committed and pushed. */
export async function POST(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id), lb = getLookbook(id);
  if (!lb) return err("Look book not found", 404);
  try { await writePackage(id); syncPackages(); return NextResponse.json({ ok: true, slug: getBrand(lb.brand_id)!.slug, brandId: lb.brand_id }); } catch (e) { return err(e); }
}
