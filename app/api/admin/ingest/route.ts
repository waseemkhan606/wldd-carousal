import { type NextRequest } from "next/server";
import { sse, err } from "@/lib/api";
import { createBrand, addLookbook } from "@/lib/db/repo";
import { ingestLookbook } from "@/lib/ingest/run";
import { proposeOptions } from "@/lib/ingest/options";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

/** Admin step 1: a look book PDF plus a brief. Reads the look book (one vision call) and proposes template options for the brief. Builds nothing yet. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const name = String(form?.get("name") ?? "").trim(), brief = String(form?.get("brief") ?? "").trim(), file = form?.get("file");
  if (!name) return err("Brand name is required.");
  if (!file || typeof file === "string") return err("Choose the look book PDF.");
  if (!brief) return err("Write the brief: what kinds of posts and carousels this brand will make.");
  const pdf = Buffer.from(await (file as File).arrayBuffer());
  return sse(async (send) => {
    const brand = createBrand(name), lb = addLookbook(brand.id, pdf);
    send("progress", { stage: "extract", detail: "Reading the look book" });
    await ingestLookbook(lb.id, (stage, detail) => send("progress", { stage, detail }), { stopAfterSpec: true, brief });
    send("progress", { stage: "options", detail: "Matching your brief to the look book's templates" });
    await proposeOptions(lb.id, brief);
    return { brandId: brand.id, lookbookId: lb.id };
  });
}
