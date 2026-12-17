import { NextResponse } from "next/server";
import { listPackages } from "@/lib/packages";
import { db } from "@/lib/db";
export const dynamic = "force-dynamic";
const DEFAULT_MIN = Number(process.env.BRAND_MIN_FIDELITY) || 85;

/** Admin overview (admin mode only, enforced in middleware): every brand package with its checks. */
export function GET() {
  const brands = db().prepare("SELECT b.id, b.name, b.slug, (SELECT id FROM lookbooks WHERE brand_id=b.id ORDER BY is_active DESC, version DESC LIMIT 1) lookbook_id, (SELECT managed FROM lookbooks WHERE brand_id=b.id ORDER BY is_active DESC, version DESC LIMIT 1) managed, (SELECT status FROM lookbooks WHERE brand_id=b.id ORDER BY is_active DESC, version DESC LIMIT 1) status, (SELECT fidelity_score FROM lookbooks WHERE brand_id=b.id ORDER BY is_active DESC, version DESC LIMIT 1) fidelity FROM brands b").all() as any[];
  const bySlug = new Map(brands.map((b) => [b.slug, b]));
  const packages = listPackages().map((p) => {
    const b = bySlug.get(p.slug), min = p.minFidelity ?? DEFAULT_MIN;
    return { ...p, brandId: b?.id ?? null, lookbookId: b?.lookbook_id ?? null, threshold: min, passes: !p.problems.length && p.minTemplate !== null && p.minTemplate >= min, weak: Object.entries(p.perTemplate).filter(([, v]) => v < min).map(([k]) => k) };
  });
  return NextResponse.json({ packages, defaultThreshold: DEFAULT_MIN });
}
