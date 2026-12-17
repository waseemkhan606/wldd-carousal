// Smoke test: load the brand packages into a throwaway data dir and render a slide from the package alone.
import fs from "node:fs";
import { syncPackages, listPackages } from "../lib/packages";
import { listBrands, listLookbooks } from "../lib/db/repo";
import { loadCtx } from "../lib/generate/ctx";
import { renderSlide, closeBrowser } from "../lib/render/renderer";
(async () => {
  console.log(listPackages().map((p) => ({ slug: p.slug, problems: p.problems, fidelity: p.fidelity, min: p.minTemplate, templates: p.templates })));
  console.log(syncPackages());
  for (const b of listBrands()) {
    const lb = listLookbooks(b.id)[0]; console.log(b.name, "lookbook", lb.id, lb.kit_path, lb.is_active, lb.fidelity_score);
    const ctx = loadCtx(lb.id);
    for (const a of ctx.manifest.archetypes) {
      const r = await renderSlide({ kitDir: ctx.kitDir, manifest: ctx.manifest, archetypeId: a.id, slots: (a as any).sample_slots, vars: { idx: 2, total: 6, handle: "@x", brand: b.name }, polish: true });
      console.log(" ", a.id, r.png.length > 50000 ? "ok" : "SMALL", r.problems.filter((p) => !/^Furniture/.test(p)).join(" | ") || "-");
      if (a.id === ctx.manifest.archetypes[0].id) fs.writeFileSync(process.argv[2] + "/pkg_first.png", r.png);
    }
  }
  await closeBrowser();
})();
