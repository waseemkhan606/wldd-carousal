import { type NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { getLookbook, getBrand } from "@/lib/db/repo";
import { inPackages } from "@/lib/packages";
import { err } from "@/lib/api";
export const dynamic = "force-dynamic";

/**
 * The brand package as it is right now, as a zip laid out like brands/<slug>/. Template fixes made on the live site live only until the
 * next deploy; this is how they get back into git (unzip into brands/, commit, push).
 */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const lb = getLookbook(Number((await params).id));
  if (!lb?.kit_path || !inPackages(lb.kit_path)) return err("Not a brand package", 404);
  const slug = getBrand(lb.brand_id)!.slug, root = path.dirname(lb.kit_path), zip = new JSZip();
  const walk = (dir: string, rel: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name), r = path.posix.join(rel, e.name); if (e.isDirectory()) walk(p, r); else zip.file(r, fs.readFileSync(p)); } };
  walk(root, slug);
  return new Response(new Uint8Array(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${slug}-package.zip"` } });
}
