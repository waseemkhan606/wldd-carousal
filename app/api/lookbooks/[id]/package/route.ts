import { type NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { getLookbook, getBrand } from "@/lib/db/repo";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";

/** One-time export of a look book as a brand package (zip): source PDF, spec, the whole template kit. Used to move a brand from the live volume into git. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const lb = getLookbook(Number((await params).id));
  if (!lb?.kit_path || !lb.spec_json) return err("Nothing to export", 404);
  const brand = getBrand(lb.brand_id)!, zip = new JSZip();
  zip.file("brand.json", JSON.stringify({ name: brand.name, slug: brand.slug, version: lb.version, fidelity: lb.fidelity_score, specEdited: !!lb.spec_user_edited }, null, 2));
  zip.file("spec.json", lb.spec_json);
  if (fs.existsSync(lb.source_path)) zip.file("source.pdf", fs.readFileSync(lb.source_path));
  const walk = (dir: string, rel: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name), r = path.posix.join(rel, e.name); if (e.isDirectory()) walk(p, r); else zip.file(r, fs.readFileSync(p)); } };
  walk(lb.kit_path, "kit");
  return new Response(new Uint8Array(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })), { headers: { "content-type": "application/zip" } });
}
