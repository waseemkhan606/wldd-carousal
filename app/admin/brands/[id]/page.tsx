"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Download, Wand2 } from "lucide-react";
import Shell from "@/components/Shell";
import { Badge, ProgressPanel, btnGhost, btnPrimary, input, toast, useProgress } from "@/components/ui";
import { api, stream } from "@/lib/client";

type Edit = { at: string; archetypes: string[]; instruction: string; summary: string };
type Detail = { lookbook: { id: number; has_kit: boolean }; archetypes: { id: string; slots: { name: string; kind: string; optional: boolean; max_words: number; max_chars: number }[] }[]; report: { perArchetype: Record<string, { score: number | null }> } | null; spec: { archetypes: { id: string; purpose: string; description: string }[] } | null };

export default function Templates() {
  const id = Number(useParams<{ id: string }>().id);
  const [brand, setBrand] = useState<{ name: string } | null>(null);
  const [lb, setLb] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [edits, setEdits] = useState<{ edits: Edit[]; canUndo: boolean; undoDepth?: number }>({ edits: [], canUndo: false });
  const [instr, setInstr] = useState(""), [target, setTarget] = useState("all"), [working, setWorking] = useState(false), [error, setError] = useState(""), [stamp, setStamp] = useState(Date.now());
  const [local, setLocal] = useState(true);
  useEffect(() => { fetch("/api/mode").then((r) => r.json()).then((j) => setLocal(!!j.local)).catch(() => {}); }, []);
  const prog = useProgress();

  const load = useCallback(async () => {
    try {
      const r = await api<any>(`/api/brands/${id}`); setBrand(r.brand);
      const l = r.lookbooks.find((x: any) => x.is_active) ?? r.lookbooks[0]; if (!l) return;
      setLb(l.id); setDetail(await api<Detail>(`/api/lookbooks/${l.id}`)); setEdits(await api(`/api/lookbooks/${l.id}/kit-edit`).catch(() => ({ edits: [], canUndo: false })));
    } catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function apply(undo = false) {
    if (!lb) return;
    setWorking(true); setError(""); prog.reset();
    try {
      const r: any = await stream(`/api/lookbooks/${lb}/kit-edit`, undo ? { undo: true } : { instruction: instr, archetype: target }, prog.push);
      await load(); setStamp(Date.now());
      if (undo) toast("Last change undone."); else { toast(r.summary || "Template updated."); setInstr(""); }
    } catch (e: any) { setError(e.message); }
    setWorking(false);
  }
  const about = (tid: string) => detail?.spec?.archetypes.find((a) => a.id === tid);

  return (
    <Shell>
      <Link href="/admin" className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-900"><ArrowLeft size={15} />Admin</Link>
      <h1 className="mt-2 text-2xl font-semibold">{brand?.name ?? "Templates"}</h1>
      {!local && <div role="note" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">You are on the live site. Template fixes made here apply to users straight away but are kept only until the next deploy. When you are happy, <span className="font-medium">download the package</span> and put it into <code>brands/</code> in the project, then commit and push, so it stays.</div>}
      <div className="mt-2 flex items-center gap-3">{lb && <a className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm hover:bg-white" href={`/api/admin/export/${lb}`}><Download size={14} />Download package</a>}</div>
      <p className="mt-3 text-sm text-neutral-500">Every template of this brand, as it renders. Say what to change and it is changed in the brand&apos;s package (in <code>brands/</code>); commit and push when it looks right.</p>

      <div className="card mt-5 p-4" data-testid="kit-edit">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Wand2 size={15} />Fix a template</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-[14rem_1fr]">
          <select className={input} value={target} onChange={(e) => setTarget(e.target.value)} disabled={working} aria-label="Template to change"><option value="all">Any template (let it decide)</option>{detail?.archetypes.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}</select>
          <textarea className={input} rows={2} value={instr} onChange={(e) => setInstr(e.target.value)} disabled={working} placeholder="e.g. Make the quiz option text bigger and give the boxes more space between them" aria-label="Instruction" />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button className={btnPrimary} disabled={working || instr.trim().length < 4} onClick={() => apply(false)}><Wand2 size={15} />{working ? "Working…" : "Make the change"}</button>
          {edits.canUndo && <button className={btnGhost} disabled={working} onClick={() => apply(true)}>Undo last change{(edits.undoDepth ?? 0) > 1 ? ` (${edits.undoDepth} steps saved)` : ""}</button>}
        </div>
        {(working || error) && <div className="mt-3 max-w-xl"><ProgressPanel log={prog.log} running={working} error={error || undefined} flow="edit" /></div>}
        {edits.edits.length > 0 && <ul className="mt-3 space-y-1.5 border-t border-neutral-100 pt-3 text-xs" data-testid="kit-edit-history">{[...edits.edits].reverse().slice(0, 6).map((e, i) => <li key={i}><span className="font-medium">{e.instruction}</span><span className="text-neutral-500"> → {e.summary}{e.archetypes.length ? ` (${e.archetypes.join(", ")})` : ""}</span></li>)}</ul>}
      </div>

      <div className="mt-5 grid gap-4 pb-10 sm:grid-cols-2 xl:grid-cols-3">
        {detail?.archetypes.map((a) => { const sc = detail.report?.perArchetype?.[a.id]?.score, ab = about(a.id); return (
          <figure key={a.id} className="card overflow-hidden" data-testid="archetype-card">
            <div className="aspect-[4/5] bg-neutral-100">{detail.lookbook.has_kit && <img src={`/api/lookbooks/${lb}/preview/${a.id}?v=${stamp}`} alt={`${a.id} template`} className="h-full w-full object-cover" />}</div>
            <figcaption className="space-y-1 p-3 text-sm"><div className="flex items-center justify-between"><span className="font-medium">{a.id}</span>{sc != null && <Badge tone="blue" title="How closely this matches the look book page">fidelity {Math.round(sc)}</Badge>}</div>{ab && <p className="text-xs text-neutral-500">{ab.purpose}</p>}<p className="text-xs text-neutral-400">{a.slots.map((s) => s.name).join(" · ")}</p></figcaption>
          </figure>); })}
      </div>
    </Shell>
  );
}
