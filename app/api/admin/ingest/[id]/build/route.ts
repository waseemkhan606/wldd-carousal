import { type NextRequest } from "next/server";
import { sse, err } from "@/lib/api";
import { applySelection } from "@/lib/ingest/options";
import { compileKit } from "@/lib/ingest/compile";
import { getLookbook } from "@/lib/db/repo";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

/** Admin step 2: build only the templates the admin chose. Body: {keep: string[]} (template ids). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id), b = await req.json().catch(() => ({}));
  if (!getLookbook(id)) return err("Look book not found", 404);
  if (!Array.isArray(b.keep)) return err("keep must be a list of template ids");
  return sse(async (send) => {
    const sel = await applySelection(id, b.keep.map(String));
    send("progress", { stage: "kit", detail: `Building ${sel.kept.length} template(s)` });
    const r = await compileKit(id, (stage, detail) => send("progress", { stage, detail }), {});
    return { fidelity: r.score, warnings: r.warnings, costUsd: r.costUsd, problems: sel.problems, kept: sel.kept };
  });
}
