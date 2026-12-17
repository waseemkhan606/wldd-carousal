"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, FileUp } from "lucide-react";
import Shell from "@/components/Shell";
import { Badge, ProgressPanel, btnGhost, btnPrimary, input, toast, useProgress } from "@/components/ui";
import { api, stream } from "@/lib/client";

type Option = { archetype: string; role: string; why: string; recommended: boolean };
type View = { brief: string; brandId: number; post_types: { name: string; kind: string; from_brief: string; options: Option[] }[]; not_in_lookbook: string[]; templates: { id: string; purpose: string; description: string; page: number | null; slots: string[] }[] };

const EXAMPLE = "Carousels that explain one surprising fact per slide, plus a weekly quiz post. Hinglish, playful tone. Topics: science, money, history.";

export default function NewBrand() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState(""), [brief, setBrief] = useState(""), [file, setFile] = useState<File | null>(null);
  const [lookbookId, setLookbookId] = useState<number | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"" | "read" | "build" | "save">("");
  const [failed, setFailed] = useState("");
  const [built, setBuilt] = useState<{ fidelity: number; warnings: string[]; costUsd: number; problems: string[]; kept: string[] } | null>(null);
  const prog = useProgress();

  // resume a look book that was already read (after a reload or a failed build): /admin/new?lookbook=ID
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get("lookbook"));
    if (!id) return;
    api<View>(`/api/admin/ingest/${id}`).then((v) => { setLookbookId(id); setView(v); setPick(new Set(v.post_types.flatMap((t) => t.options.filter((o) => o.recommended).map((o) => o.archetype)))); setStep(2); }).catch((e) => setFailed(e.message));
  }, []);

  async function read() {
    setBusy("read"); setFailed(""); prog.reset();
    try {
      const fd = new FormData(); fd.append("name", name); fd.append("brief", brief); fd.append("file", file!);
      const r = await stream<{ lookbookId: number }>("/api/admin/ingest", fd, prog.push);
      setLookbookId(r.lookbookId);
      const v = await api<View>(`/api/admin/ingest/${r.lookbookId}`);
      setView(v); setPick(new Set(v.post_types.flatMap((t) => t.options.filter((o) => o.recommended).map((o) => o.archetype)))); setStep(2);
    } catch (e: any) { setFailed(e.message); }
    setBusy("");
  }
  async function build() {
    setBusy("build"); setFailed(""); prog.reset();
    try { setBuilt(await stream(`/api/admin/ingest/${lookbookId}/build`, { keep: [...pick] }, prog.push)); setStep(3); }
    catch (e: any) { setFailed(e.message); }
    setBusy("");
  }
  async function save() {
    setBusy("save"); setFailed("");
    try { const r = await api<{ slug: string; brandId: number }>(`/api/admin/ingest/${lookbookId}/save`, { method: "POST" }); toast(`Saved to brands/${r.slug}. Commit and push it.`); router.push("/admin"); }
    catch (e: any) { setFailed(e.message); }
    setBusy("");
  }
  const toggle = (id: string) => setPick((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const tmpl = (id: string) => view?.templates.find((t) => t.id === id);

  return (
    <Shell>
      <Link href="/admin" className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-900"><ArrowLeft size={15} />Admin</Link>
      <h1 className="mt-2 text-2xl font-semibold">New brand</h1>
      <ol className="mt-3 flex gap-2 text-xs">{["1  Look book and brief", "2  Choose templates", "3  Check and save"].map((l, i) => <li key={l} className={`rounded-full px-3 py-1 ${step === i + 1 ? "bg-neutral-900 text-white" : step > i + 1 ? "bg-emerald-100 text-emerald-900" : "bg-neutral-100 text-neutral-500"}`}>{l}</li>)}</ol>

      {step === 1 && (busy === "read" ? <div className="mt-6 max-w-xl"><ProgressPanel log={prog.log} running error={failed || undefined} flow="readBook" /></div> : (
        <div className="mt-6 max-w-2xl space-y-4">
          <label className="block text-sm font-medium">Brand name<input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
          <div>
            <p className="text-sm font-medium">Look book PDF</p>
            <label className="mt-1 flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-neutral-300 p-6 text-center hover:border-neutral-400">
              <FileUp size={24} className={file ? "text-emerald-600" : "text-neutral-400"} /><span className="text-sm font-medium">{file ? file.name : "Choose the PDF"}</span>
              <input type="file" accept="application/pdf" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          <label className="block text-sm font-medium">Brief: what will this brand post?
            <textarea className={`${input} mt-1`} rows={5} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={EXAMPLE} />
            <span className="mt-1 block text-xs font-normal text-neutral-500">Kinds of posts and carousels, topics, language, tone. The templates offered next, and how the copy is written later, follow this.</span>
          </label>
          {failed && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{failed}</p>}
          <button className={btnPrimary} disabled={!name.trim() || !file || !brief.trim()} onClick={read}>Read the look book and suggest templates</button>
          <p className="text-xs text-neutral-500">This reads the PDF once with a vision model (about $1 of model credit, using the key in Settings). Nothing is built yet.</p>
        </div>
      ))}

      {step === 2 && view && (busy === "build" ? <div className="mt-6 max-w-xl"><ProgressPanel log={prog.log} running error={failed || undefined} flow="build" /></div> : (
        <div className="mt-6 space-y-6">
          <p className="max-w-3xl rounded-lg bg-neutral-50 p-3 text-sm text-neutral-700"><span className="font-medium">Your brief:</span> {view.brief}</p>
          {view.post_types.map((t) => (
            <section key={t.name} data-testid="post-type">
              <h2 className="flex items-center gap-2 text-base font-semibold">{t.name}<Badge>{t.kind}</Badge></h2>
              {t.from_brief && <p className="text-xs text-neutral-500">{t.from_brief}</p>}
              <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {t.options.map((o) => { const T = tmpl(o.archetype), on = pick.has(o.archetype); return (
                  <button key={o.archetype} type="button" onClick={() => toggle(o.archetype)} aria-pressed={on} className={`card overflow-hidden text-left transition ${on ? "ring-2 ring-neutral-900" : "opacity-80 hover:opacity-100"}`}>
                    <div className="aspect-[4/5] bg-neutral-100">{T?.page ? <img src={`/api/admin/ingest/${lookbookId}/page/${T.page}`} alt={`Look book page ${T.page}`} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-xs text-neutral-400">no page sample</div>}</div>
                    <div className="space-y-1 p-3"><div className="flex items-center gap-1.5 text-sm font-medium">{on && <Check size={14} className="text-emerald-600" />}{o.archetype}{o.role && <Badge>{o.role}</Badge>}{o.recommended && <Badge tone="green">suggested</Badge>}</div><p className="text-xs text-neutral-600">{o.why}</p></div>
                  </button>); })}
              </div>
            </section>
          ))}
          {view.not_in_lookbook.length > 0 && <div role="note" className="max-w-3xl rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-medium">Your brief asks for things this look book does not draw</p><ul className="mt-1 list-disc pl-5">{view.not_in_lookbook.map((x) => <li key={x}>{x}</li>)}</ul><p className="mt-1 text-xs">No template is invented for these, so every template stays exactly like the look book. Add a page for them to the look book and read it again.</p></div>}
          {(() => { const ids = new Set(view.post_types.flatMap((t) => t.options.map((o) => o.archetype))), rest = view.templates.filter((t) => !ids.has(t.id)); return rest.length > 0 && (
            <section><h2 className="text-base font-semibold">Other templates in the look book</h2><div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{rest.map((T) => { const on = pick.has(T.id); return (
              <button key={T.id} type="button" onClick={() => toggle(T.id)} aria-pressed={on} className={`card overflow-hidden text-left ${on ? "ring-2 ring-neutral-900" : "opacity-80 hover:opacity-100"}`}>
                <div className="aspect-[4/5] bg-neutral-100">{T.page && <img src={`/api/admin/ingest/${lookbookId}/page/${T.page}`} alt="" className="h-full w-full object-cover" />}</div>
                <div className="p-3 text-sm font-medium">{on && <Check size={14} className="mr-1 inline text-emerald-600" />}{T.id}<p className="text-xs font-normal text-neutral-600">{T.purpose}</p></div>
              </button>); })}</div></section>); })()}
          {failed && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{failed}</p>}
          <div className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t border-neutral-200 bg-[var(--bg)]/95 px-4 py-3 backdrop-blur"><span className="text-sm text-neutral-600">{pick.size} template{pick.size === 1 ? "" : "s"} chosen</span><button className={`${btnPrimary} ml-auto`} disabled={pick.size === 0} onClick={build}>Create these templates</button></div>
        </div>
      ))}

      {step === 3 && built && (
        <div className="mt-6 max-w-2xl space-y-4">
          <div className="card p-4"><p className="text-sm font-semibold">{built.kept.length} templates built · fidelity {Math.round(built.fidelity)} · cost ${built.costUsd.toFixed(2)}</p>
            {built.problems.map((p) => <p key={p} className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{p}</p>)}
            {built.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-neutral-600">{built.warnings.slice(0, 8).map((w) => <li key={w}>{w}</li>)}</ul>}</div>
          <p className="text-sm text-neutral-700">Look at the templates next to the look book pages, fix anything with instructions, then save. Saving writes the package into <code>brands/</code> for you to commit and push.</p>
          {failed && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{failed}</p>}
          <div className="flex gap-2"><Link href={`/admin/brands/${view?.brandId}`} className={btnGhost}>Review and fix the templates</Link><button className={btnPrimary} disabled={busy === "save"} onClick={save}>{busy === "save" ? "Saving…" : "Save as brand package"}</button><button className={btnGhost} onClick={() => setStep(2)}>Change the choice</button></div>
        </div>
      )}
    </Shell>
  );
}
