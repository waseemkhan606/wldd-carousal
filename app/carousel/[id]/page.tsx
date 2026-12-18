"use client";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, Download, FileText, Layers, ListChecks, Loader2, PencilLine, ReceiptText, RefreshCw, Trash2, Wand2 } from "lucide-react";
import Shell from "@/components/Shell";
import Checklist, { type CL } from "@/components/Checklist";
import { Badge, Modal, ProgressPanel, Skeleton, Tabs, btnAccent, btnDanger, btnGhost, btnPrimary, input, toast, useProgress } from "@/components/ui";
import { api, inr, stream, usd } from "@/lib/client";

type Platform = "instagram" | "linkedin";
type SlideImage = { brief: string; file?: string; box?: { x: number; y: number; w: number; h: number }; fit?: "cover" | "contain" };
type SlotStyle = { font?: string; size?: number; align?: "left" | "center" | "right"; color?: string; weight?: number; italic?: boolean; upper?: boolean; spacing?: number; lineHeight?: number; dx?: number; dy?: number };
type SlideCopy = { idx: number; archetype: string; slots: Record<string, string>; overrides?: Partial<Record<Platform, Record<string, string>>>; image?: SlideImage; art?: { svg: string; subject?: string }; styles?: Record<string, SlotStyle> };
type Detail = {
  carousel: { id: number; brand_id: number; topic: string; language: string; status: string; flags: Record<string, string[]>; copy: { format?: string; slides: SlideCopy[]; captions: Record<Platform, { text: string; hashtags: string[] }>; sources_note?: string; cover?: { considered: number; picked: number; angle?: string; reason: string } } };
  slides: { id: number; idx: number; version: number }[];
  cost: { carousel: { rows: any[]; usd: number; inr: number }; ingest_one_time: { usd: number; inr: number }; ingest_amortised_over_carousels_so_far: { usd: number; inr: number; carousels: number } };
  kit: { brand: string; fonts?: string[]; archetypes: { id: string; art?: boolean; slots: { name: string; kind: string; optional: boolean; max_words: number; max_chars: number }[] }[] } | null;
};
const words = (t: string) => t.replace(/\*(?=\S)([^*\n]*?\S)\*/g, "$1").trim().split(/\s+/).filter(Boolean).length;
const DL = [["all", "Everything (ZIP)"], ["instagram_pdf", "Instagram PDF"], ["instagram_zip", "Instagram PNGs"], ["linkedin_pdf", "LinkedIn PDF"], ["captions", "Captions"], ["cost", "Cost report"]] as const;
type Tab = "checklist" | "edit" | "captions" | "cost";

export default function CarouselPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<Detail | null>(null);
  const [cl, setCl] = useState<CL | null>(null);
  const [clErr, setClErr] = useState("");
  const [clLoading, setClLoading] = useState(true);
  const [rechecking, setRechecking] = useState(false);
  const [platform, setPlatform] = useState<Platform>("instagram");
  const [idx, setIdx] = useState(1);
  const [tab, setTab] = useState<Tab>("checklist");
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [archetype, setArchetype] = useState("");
  const [regen, setRegen] = useState(false);
  const router = useRouter();
  const [uploading, setUploading] = useState<number | null>(null);
  const [boxDraft, setBoxDraft] = useState<{ x: string; y: string; w: string; h: string; fit: "cover" | "contain" } | null>(null);
  const [fixText, setFixText] = useState("");
  const [fixScope, setFixScope] = useState<"all" | "this">("all");
  const [fixing, setFixing] = useState(false);
  const [fixErr, setFixErr] = useState("");
  const [fixInfo, setFixInfo] = useState<{ edits: { at: string; instruction: string; summary: string; slides: number[] }[]; canUndo: boolean; undoDepth?: number }>({ edits: [], canUndo: false });
  const fixProg = useProgress();
  const [delOpen, setDelOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadChecklist = useCallback(() => { setClLoading(true); return api<CL>(`/api/carousels/${id}/checklist`).then((c) => { setCl(c); setClErr(""); }).catch((e) => setClErr(e.message)).finally(() => setClLoading(false)); }, [id]);
  const load = useCallback(() => api<Detail>(`/api/carousels/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
  const loadFixes = useCallback(() => api<any>(`/api/carousels/${id}/edit`).then(setFixInfo).catch(() => setFixInfo({ edits: [], canUndo: false })), [id]);
  useEffect(() => { load(); loadChecklist(); loadFixes(); }, [load, loadChecklist, loadFixes]);
  useEffect(() => { setDrafts({}); setArchetype(""); }, [idx]);

  const n = d?.carousel.copy.slides.length ?? 0;
  const go = useCallback((i: number) => setIdx((c) => Math.min(Math.max(1, i), n || 1)), [n]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return; if (e.key === "ArrowRight") setIdx((c) => Math.min(c + 1, n)); if (e.key === "ArrowLeft") setIdx((c) => Math.max(c - 1, 1)); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [n]);

  const slide = d?.carousel.copy.slides.find((s) => s.idx === idx);
  const row = d?.slides.find((s) => s.idx === idx);
  const arch = useMemo(() => d?.kit?.archetypes.find((a) => a.id === slide?.archetype), [d, slide]);
  const failing = useMemo(() => new Set((cl?.items ?? []).filter((i) => i.status === "fail").flatMap((i) => i.slides)), [cl]);
  const valueOf = (slot: string) => drafts[slot] ?? slide?.overrides?.[platform]?.[slot] ?? slide?.slots[slot] ?? "";
  const platformSpecific = (slot: string) => !!slide?.overrides?.[platform] && slot in slide.overrides[platform]!;

  const [styleOpen, setStyleOpen] = useState<string | null>(null);
  const [styleBusy, setStyleBusy] = useState(false);
  const [artNote, setArtNote] = useState(""), [artBusy, setArtBusy] = useState(false);
  async function artOp(kind: "redraw" | "remove") {
    setArtBusy(true);
    try { await api(`/api/carousels/${id}/slides/${idx}/art`, kind === "redraw" ? { method: "POST", json: { note: artNote } } : { method: "DELETE" }); setArtNote(""); await Promise.all([load(), loadChecklist()]); toast(kind === "redraw" ? "Illustration redrawn" : "Illustration removed"); }
    catch (e: any) { toast(e.message, "err"); }
    setArtBusy(false);
  }
  async function saveStyle(slot: string, style: SlotStyle | null) {
    setStyleBusy(true);
    try { await api(`/api/carousels/${id}/slides/${idx}/style`, { method: "PATCH", json: { slot, style } }); await Promise.all([load(), loadChecklist()]); }
    catch (e: any) { toast(e.message, "err"); }
    setStyleBusy(false);
  }
  async function saveSlot(slot: string) {
    if (drafts[slot] === undefined) return;
    setSaving(slot);
    try {
      const r = await api<{ issues: { msg: string }[] }>(`/api/carousels/${id}/slides/${idx}`, { method: "PATCH", json: { platform: platformSpecific(slot) ? platform : "both", slot, text: drafts[slot] } });
      setDrafts((x) => { const c = { ...x }; delete c[slot]; return c; });
      toast(r.issues.length ? "Saved. Some limits still need attention." : "Saved and re-rendered. No AI call, no cost.", r.issues.length ? "info" : "ok");
      await Promise.all([load(), loadChecklist()]);
    } catch (e: any) { toast(`Could not save: ${e.message}`, "err"); }
    setSaving(null);
  }
  async function regenerate() {
    if (!row) return; setRegen(true);
    try { await api(`/api/slides/${row.id}/regen`, { method: "POST", json: { instruction, archetype: archetype || undefined } }); setInstruction(""); toast("Slide regenerated. The other slides were not touched."); await Promise.all([load(), loadChecklist()]); }
    catch (e: any) { toast(`Regeneration failed: ${e.message}`, "err"); }
    setRegen(false);
  }
  async function uploadImage(slideIdx: number, file: File | undefined) {
    if (!file) return; setUploading(slideIdx);
    try {
      const fd = new FormData(); fd.append("file", file);
      const res = await fetch(`/api/carousels/${id}/slides/${slideIdx}/image`, { method: "POST", body: fd, credentials: "same-origin" });
      const j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(j.error || `Upload failed (${res.status})`);
      setIdx(slideIdx); setBoxDraft(null); toast("Picture added and the slide re-rendered."); await Promise.all([load(), loadChecklist()]);
    } catch (e: any) { toast(`Could not add the picture: ${e.message}`, "err"); }
    setUploading(null);
  }
  async function removeImage(slideIdx: number) {
    try { await api(`/api/carousels/${id}/slides/${slideIdx}/image`, { method: "DELETE" }); setBoxDraft(null); toast("Picture removed. The slide is waiting for one again."); await Promise.all([load(), loadChecklist()]); }
    catch (e: any) { toast(`Could not remove it: ${e.message}`, "err"); }
  }
  async function placeImage() {
    if (!boxDraft) return;
    try { await api(`/api/carousels/${id}/slides/${idx}/image`, { method: "PATCH", json: { box: { x: Number(boxDraft.x), y: Number(boxDraft.y), w: Number(boxDraft.w), h: Number(boxDraft.h) }, fit: boxDraft.fit } }); setBoxDraft(null); toast("Picture moved."); await load(); }
    catch (e: any) { toast(e.message, "err"); }
  }
  async function applyFix(undo = false) {
    setFixing(true); setFixErr(""); fixProg.reset();
    try {
      const r: any = await stream(`/api/carousels/${id}/edit`, undo ? { undo: true } : { instruction: fixText, slides: fixScope === "this" ? [idx] : undefined }, fixProg.push);
      await Promise.all([load(), loadChecklist(), loadFixes()]);
      if (undo) toast("Last change undone."); else { toast(r?.changed?.length ? `${r.summary || "Changed."} (slide${r.changed.length > 1 ? "s" : ""} ${r.changed.join(", ")})` : r?.summary || "Nothing needed to change."); setFixText(""); if (r?.unconfirmed?.length) toast("Some facts could not be confirmed: see the flags on the slide.", "info"); }
    } catch (e: any) { setFixErr(e.message); }
    setFixing(false);
  }
  async function recheck() {
    setRechecking(true);
    try { const r = await api<{ reviewed: number; checklist: CL }>(`/api/carousels/${id}/checklist`, { method: "POST" }); setCl(r.checklist); toast(`AI check done: ${r.reviewed} guideline${r.reviewed === 1 ? "" : "s"} reviewed.`); await load(); }
    catch (e: any) { toast(`AI check unavailable: ${e.message}`, "err"); }
    setRechecking(false);
  }

  if (error) return <Shell><p role="alert" className="text-rose-700">{error}</p></Shell>;
  if (!d) return <Shell wide><div className="grid gap-5 lg:grid-cols-[6rem_minmax(0,30rem)_1fr]"><Skeleton className="h-96" /><Skeleton className="aspect-[4/5]" /><Skeleton className="h-[34rem]" /></div></Shell>;
  const c = d.carousel, png = (i: number, v: number) => `/api/carousels/${id}/png/${platform}/${i}?v=${v}`, cap = c.copy.captions[platform], fails = cl?.summary.fail ?? 0;
  const format = c.copy.format ? c.copy.format.replace(/-/g, " ") : "";
  const needPics = c.copy.slides.filter((x) => x.image && !x.image.file).map((x) => x.idx), picSlides = c.copy.slides.filter((x) => x.image);

  return (
    <Shell wide>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link href={`/brands/${c.brand_id}`} className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-900"><ArrowLeft size={15} />{d.kit?.brand ?? "Brand"}</Link>
        <h1 className="min-w-0 max-w-3xl truncate text-xl font-semibold" title={c.topic}>{c.topic}</h1>
        <Badge>{c.language === "hi" ? "हिंदी" : c.language === "hinglish" ? "Hinglish" : "English"}</Badge>
        {format && <Badge tone="indigo"><Layers size={11} />{format}</Badge>}
        {needPics.length > 0 && <Badge tone="amber">needs images</Badge>}
        {cl && <Badge tone={fails ? "red" : cl.summary.pending ? "amber" : "green"}>{fails ? `${fails} to fix` : cl.summary.pending ? `${cl.summary.pending} to decide` : "all guidelines followed"}</Badge>}
        <div className="ml-auto flex items-center gap-2">
          <button className={btnDanger} onClick={() => setDelOpen(true)} aria-label="Delete this carousel" title="Delete this carousel"><Trash2 size={15} /><span className="hidden sm:inline">Delete</span></button>
          <div className="inline-flex overflow-hidden rounded-lg border border-neutral-300 bg-white" role="tablist" aria-label="Platform">
            {(["instagram", "linkedin"] as Platform[]).map((p) => <button key={p} role="tab" aria-selected={platform === p} onClick={() => setPlatform(p)} className={`px-3.5 py-1.5 text-sm font-medium transition ${platform === p ? "bg-neutral-900 text-white" : "hover:bg-neutral-50"}`}>{p === "instagram" ? "Instagram" : "LinkedIn"}</button>)}
          </div>
          <details className="relative">
            <summary className={`${btnPrimary} cursor-pointer list-none`} title={needPics.length ? "Add the pictures first" : undefined}><Download size={15} />Download</summary>
            <div className="pop card absolute right-0 z-30 mt-2 w-52 p-1.5 shadow-xl">{needPics.length > 0 && <p className="px-3 py-2 text-xs text-amber-800">Slides with pictures to add are not downloadable yet: {needPics.join(", ")}. Captions and the cost report are.</p>}{DL.filter(([k]) => !needPics.length || ["captions", "cost"].includes(k)).map(([k, label]) => <a key={k} href={`/api/export/${id}?kind=${k}`} className="block rounded-lg px-3 py-2 text-sm hover:bg-neutral-100">{label}</a>)}</div>
          </details>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[5.5rem_minmax(0,29rem)_minmax(0,1fr)] xl:grid-cols-[5.5rem_minmax(0,32rem)_minmax(0,1fr)]">
        {/* slide rail */}
        <div className="thin-scroll flex gap-2 overflow-x-auto pb-1 lg:max-h-[calc(100vh-9rem)] lg:flex-col lg:overflow-y-auto lg:pb-0" data-testid="strip">
          {c.copy.slides.map((s) => { const r = d.slides.find((x) => x.idx === s.idx)!; return (
            <button key={s.idx} onClick={() => setIdx(s.idx)} aria-label={`Slide ${s.idx}${failing.has(s.idx) ? ", needs attention" : ""}`} aria-current={idx === s.idx} className={`relative w-[4.6rem] shrink-0 overflow-hidden rounded-lg border-2 bg-white transition lg:w-full ${idx === s.idx ? "border-indigo-600 shadow-md" : "border-transparent opacity-80 hover:opacity-100"}`}>
              <img src={png(s.idx, r.version)} alt="" className="w-full" loading="lazy" />
              {failing.has(s.idx) && <span className="absolute right-1 top-1 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-white" aria-hidden />}
              <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 text-[10px] font-medium text-white">{s.idx}</span>
            </button>); })}
        </div>

        {/* preview */}
        <div className="min-w-0">
          <div className="relative">
            <img src={png(idx, row?.version ?? 1)} alt={`Slide ${idx} preview`} className="w-full rounded-2xl border border-[var(--line)] shadow-lg" data-testid="preview" />
            <button aria-label="Previous slide" onClick={() => go(idx - 1)} disabled={idx <= 1} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 shadow-md ring-1 ring-black/5 transition hover:bg-white disabled:opacity-0"><ChevronLeft size={18} /></button>
            <button aria-label="Next slide" onClick={() => go(idx + 1)} disabled={idx >= n} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 shadow-md ring-1 ring-black/5 transition hover:bg-white disabled:opacity-0"><ChevronRight size={18} /></button>
          </div>
          <p className="mt-2.5 text-center text-xs text-neutral-500">Slide {idx} of {n} · {slide?.archetype} · v{row?.version}{idx === 1 && c.copy.cover ? ` · cover picked from ${c.copy.cover.considered} candidates${c.copy.cover.angle ? ` (${c.copy.cover.angle})` : ""}` : ""} · use ← → to move</p>
          {picSlides.length > 0 && (
            <div className={`card mt-4 p-4 ${needPics.length ? "border-amber-300" : ""}`} data-testid="carousel-images">
              <h2 className="text-sm font-semibold">Pictures for this carousel</h2>
              <p className="mt-0.5 text-xs text-neutral-500">{needPics.length ? `Not ready yet: ${needPics.length} slide${needPics.length > 1 ? "s" : ""} need${needPics.length > 1 ? "" : "s"} a picture from you. Add them and the carousel becomes ready.` : "All pictures are in. You can replace, move or remove any of them."}</p>
              <ul className="mt-3 space-y-2">
                {picSlides.map((x) => (
                  <li key={x.idx} className="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 p-2 text-sm">
                    <button className="rounded bg-neutral-900 px-2 py-0.5 text-xs font-medium text-white" onClick={() => { setIdx(x.idx); setBoxDraft(null); }}>Slide {x.idx}</button>
                    <span className="min-w-0 flex-1 text-xs text-neutral-700">{x.image!.brief}</span>
                    {x.image!.file ? <Badge tone="green">added</Badge> : <Badge tone="amber">needed</Badge>}
                    <label className={`${btnGhost} cursor-pointer text-xs`}>{uploading === x.idx ? "Uploading…" : x.image!.file ? "Replace" : "Upload picture"}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading !== null} onChange={(e) => { uploadImage(x.idx, e.target.files?.[0]); e.target.value = ""; }} /></label>
                    {x.image!.file && <button className={`${btnGhost} text-xs`} onClick={() => removeImage(x.idx)}>Remove</button>}
                  </li>
                ))}
              </ul>
              {slide?.image?.file && slide.image.box && (() => { const b = boxDraft ?? { x: String(slide.image!.box!.x), y: String(slide.image!.box!.y), w: String(slide.image!.box!.w), h: String(slide.image!.box!.h), fit: slide.image!.fit ?? "cover" }; const set = (k: "x" | "y" | "w" | "h", v: string) => setBoxDraft({ ...b, [k]: v }); return (
                <div className="mt-3 border-t border-neutral-100 pt-3 text-xs">
                  <p className="font-medium">Slide {idx}: position and size (pixels on the 1080 × 1350 slide)</p>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    {([["x", "Left"], ["y", "Top"], ["w", "Width"], ["h", "Height"]] as const).map(([k, label]) => <label key={k} className="flex flex-col gap-0.5">{label}<input className={input} type="number" value={b[k]} onChange={(e) => set(k, e.target.value)} /></label>)}
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <select className={`${input} w-auto`} value={b.fit} onChange={(e) => setBoxDraft({ ...b, fit: e.target.value as "cover" | "contain" })} aria-label="How the picture fills its box"><option value="cover">Fill the box (crop edges)</option><option value="contain">Show the whole picture</option></select>
                    <button className={btnPrimary} disabled={!boxDraft} onClick={placeImage}>Apply</button>
                  </div>
                </div>); })()}
            </div>
          )}
          <div className="card mt-4 p-4" data-testid="carousel-fix">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Wand2 size={15} />Fix this carousel with instructions</h2>
            <p className="mt-0.5 text-xs text-neutral-500">Say what is wrong or what to change. Only that changes; the changed text is fact-checked against the web, and you can undo it. Costs about ₹3 to ₹10.</p>
            <textarea className={`${input} mt-2`} rows={2} value={fixText} onChange={(e) => setFixText(e.target.value)} disabled={fixing} placeholder='e.g. "Slide 3 has the wrong release date, use the official one" or "make every tag shorter"' aria-label="Instruction for this carousel" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select className={`${input} w-auto`} value={fixScope} onChange={(e) => setFixScope(e.target.value as "all" | "this")} disabled={fixing} aria-label="Where to apply the change">
                <option value="all">Any slide it applies to</option>
                <option value="this">Only slide {idx}</option>
              </select>
              <button className={btnPrimary} disabled={fixing || fixText.trim().length < 4} onClick={() => applyFix(false)}>{fixing ? <Loader2 size={15} className="animate-spin" /> : <Wand2 size={15} />}{fixing ? "Working…" : "Make the change"}</button>
              {fixInfo.canUndo && <button className={btnGhost} disabled={fixing} onClick={() => applyFix(true)}>Undo last change{(fixInfo.undoDepth ?? 0) > 1 ? ` (${fixInfo.undoDepth} saved)` : ""}</button>}
            </div>
            {(fixing || fixErr) && <div className="mt-3"><ProgressPanel log={fixProg.log} running={fixing} error={fixErr || undefined} flow="carouselEdit" /></div>}
            {fixInfo.edits.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-t border-neutral-100 pt-3 text-xs" data-testid="carousel-fix-history">
                {[...fixInfo.edits].reverse().slice(0, 5).map((e, i) => <li key={i}><span className="font-medium">{e.instruction}</span><span className="text-neutral-500"> → {e.summary}{e.slides.length ? ` (slide${e.slides.length > 1 ? "s" : ""} ${e.slides.join(", ")})` : ""}</span></li>)}
              </ul>
            )}
          </div>
        </div>

        {/* side panel */}
        <aside className="card thin-scroll min-w-0 p-4 lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100vh-5.5rem)] lg:overflow-y-auto" aria-label="Carousel details">
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[
            { id: "checklist", label: <><ListChecks size={15} />Checklist</>, badge: fails ? <span className="rounded-full bg-rose-600 px-1.5 text-[10px] font-semibold text-white">{fails}</span> : undefined },
            { id: "edit", label: <><PencilLine size={15} />Edit</> },
            { id: "captions", label: <><FileText size={15} />Captions</> },
            { id: "cost", label: <><ReceiptText size={15} />Cost</> },
          ]} />
          <div className="mt-4">
            {tab === "checklist" && <Checklist data={cl} loading={clLoading} error={clErr} onSlide={(i) => { setIdx(i); setTab("edit"); }} onRecheck={recheck} rechecking={rechecking} lookbookLabel={d.kit?.brand} />}

            {tab === "edit" && (
              <div className="space-y-5">
                {(c.flags[String(idx)] ?? []).length > 0 && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-medium">Needs your attention</p><ul className="mt-1 list-disc pl-5">{c.flags[String(idx)].map((f, i) => <li key={i}>{f}</li>)}</ul></div>}
                <section>
                  <h2 className="text-sm font-semibold">Slide {idx} text <span className="font-normal text-neutral-500">· edits cost ₹0</span></h2>
                  <div className="mt-3 space-y-3">
                    {arch?.slots.map((sl) => { const v = valueOf(sl.name), w = words(v), over = w > sl.max_words || [...v].length > sl.max_chars; return (
                      <div key={sl.name}>
                        <label htmlFor={`slot-${sl.name}`} className="flex items-center justify-between text-xs font-medium text-neutral-600">
                          <span className="flex items-center gap-1.5">{sl.name}<span className="font-normal text-neutral-400">{sl.kind}{sl.optional ? ", optional" : ""}</span>{platformSpecific(sl.name) && <Badge tone="blue">{platform} only</Badge>}</span>
                          <span className={over ? "font-semibold text-rose-600" : "text-neutral-400"}>{w}/{sl.max_words} words · {[...v].length}/{sl.max_chars}</span>
                        </label>
                        <div className="mt-1 flex gap-2">
                          <textarea id={`slot-${sl.name}`} rows={sl.kind === "body" || sl.kind === "list" ? 3 : 1} className={`${input} ${over ? "!border-rose-400" : ""}`} value={v} onChange={(e) => setDrafts((x) => ({ ...x, [sl.name]: e.target.value }))} onBlur={() => saveSlot(sl.name)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && sl.kind !== "list") { e.preventDefault(); (e.target as HTMLElement).blur(); } }} />
                          {drafts[sl.name] !== undefined && <button className={btnPrimary} disabled={saving === sl.name} onMouseDown={(e) => e.preventDefault()} onClick={() => saveSlot(sl.name)}>{saving === sl.name ? <Loader2 size={14} className="animate-spin" /> : "Save"}</button>}
                        </div>
                        {(() => { const cur: SlotStyle = slide?.styles?.[sl.name] ?? {}, open = styleOpen === sl.name, n = Object.keys(cur).length; const set = (patch: Partial<SlotStyle>) => { const next: Record<string, unknown> = { ...cur, ...patch }; for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === "" || next[k] === false) delete next[k]; saveStyle(sl.name, next as SlotStyle); }; const num = (k: "size" | "spacing" | "lineHeight" | "dx" | "dy", label: string, step: number, ph: string) => <label className="flex flex-col gap-0.5">{label}<input key={`${sl.name}-${k}-${cur[k] ?? ""}`} className={input} type="number" step={step} defaultValue={cur[k] ?? ""} placeholder={ph} disabled={styleBusy} onBlur={(e) => { const v = e.target.value === "" ? undefined : Number(e.target.value); if (v !== cur[k]) set({ [k]: v } as Partial<SlotStyle>); }} /></label>; return (
                          <div className="mt-1">
                            <button type="button" className="text-xs font-medium text-neutral-500 hover:text-neutral-900" aria-expanded={open} onClick={() => setStyleOpen(open ? null : sl.name)}>{open ? "Hide" : "Font, size, alignment"}{n > 0 && !open ? ` · ${n} changed` : ""}</button>
                            {open && (
                              <div className="mt-2 rounded-lg border border-neutral-200 p-3 text-xs" data-testid={`style-${sl.name}`}>
                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                  <label className="flex flex-col gap-0.5">Font<select className={input} value={cur.font ?? ""} disabled={styleBusy} onChange={(e) => set({ font: e.target.value || undefined })}><option value="">Template font</option>{(d.kit?.fonts ?? []).map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
                                  <label className="flex flex-col gap-0.5">Alignment<select className={input} value={cur.align ?? ""} disabled={styleBusy} onChange={(e) => set({ align: (e.target.value || undefined) as SlotStyle["align"] })}><option value="">Template</option><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></label>
                                  <label className="flex flex-col gap-0.5">Weight<select className={input} value={cur.weight ?? ""} disabled={styleBusy} onChange={(e) => set({ weight: e.target.value ? Number(e.target.value) : undefined })}><option value="">Template</option>{[300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}</select></label>
                                  {num("size", "Size (px)", 1, "auto fit")}
                                  {num("spacing", "Letter spacing (em)", 0.01, "0")}
                                  {num("lineHeight", "Line height", 0.05, "template")}
                                  {num("dx", "Nudge right (px)", 1, "0")}
                                  {num("dy", "Nudge down (px)", 1, "0")}
                                  <label className="flex flex-col gap-0.5">Colour<span className="flex gap-1"><input type="color" aria-label="Text colour" className="h-9 w-10 rounded border border-neutral-200" value={cur.color ?? "#111111"} disabled={styleBusy} onChange={(e) => set({ color: e.target.value })} />{cur.color && <button type="button" className={btnGhost} onClick={() => set({ color: undefined })}>Template</button>}</span></label>
                                </div>
                                <div className="mt-2 flex flex-wrap items-center gap-4">
                                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!cur.italic} disabled={styleBusy} onChange={(e) => set({ italic: e.target.checked })} />Italic</label>
                                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!cur.upper} disabled={styleBusy} onChange={(e) => set({ upper: e.target.checked })} />UPPERCASE</label>
                                  <button type="button" className={`${btnGhost} ml-auto`} disabled={styleBusy || n === 0} onClick={() => saveStyle(sl.name, null)}>Reset this box</button>
                                </div>
                                <p className="mt-2 text-neutral-400">Changes apply to both Instagram and LinkedIn and re-render instantly, free. A fixed size that does not fit is flagged.</p>
                              </div>)}
                          </div>); })()}
                      </div>); })}
                  </div>
                </section>
                {arch?.art && <section className="rounded-xl bg-neutral-50 p-3" data-testid="art-panel">
                  <h2 className="text-sm font-semibold">Illustration <span className="font-normal text-neutral-500">· {slide?.art?.svg ? `drawn for this topic: ${slide.art.subject ?? "custom"}` : "none on this slide"}</span></h2>
                  <p className="text-xs text-neutral-500">Drawn fresh for the topic, in the brand's style. Redrawing is one small AI call.</p>
                  <input className={`${input} mt-2`} placeholder='optional, e.g. "make it a ringed planet" or "only two hearts"' value={artNote} onChange={(e) => setArtNote(e.target.value)} />
                  <div className="mt-2 flex gap-2">
                    <button className={btnAccent} disabled={artBusy} onClick={() => artOp("redraw")}>{artBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{artBusy ? "Drawing…" : slide?.art?.svg ? "Redraw" : "Draw one"}</button>
                    {slide?.art?.svg && <button className={btnGhost} disabled={artBusy} onClick={() => artOp("remove")}>Remove</button>}
                  </div>
                </section>}
                <section className="rounded-xl bg-neutral-50 p-3">
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Wand2 size={15} />Regenerate this slide</h2>
                  <p className="text-xs text-neutral-500">One small AI call. Only this slide changes.</p>
                  <input className={`${input} mt-2`} placeholder='e.g. "make it punchier" or "use a different number"' value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !regen && regenerate()} />
                  <div className="mt-2 flex gap-2">
                    <select className={input} value={archetype} onChange={(e) => setArchetype(e.target.value)} aria-label="Template"><option value="">Keep template ({slide?.archetype})</option>{d.kit?.archetypes.filter((a) => a.id !== slide?.archetype).map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}</select>
                    <button className={btnAccent} disabled={regen} onClick={regenerate}>{regen ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{regen ? "Working…" : "Regenerate"}</button>
                  </div>
                </section>
              </div>
            )}

            {tab === "captions" && (
              <div className="space-y-3">
                <p className="text-xs text-neutral-500">What you'll post with the {platform === "instagram" ? "Instagram" : "LinkedIn"} carousel.</p>
                <pre className="whitespace-pre-wrap rounded-xl bg-neutral-50 p-3 text-sm leading-relaxed">{cap.text}{c.copy.sources_note ? `\n\nSources and assumptions: ${c.copy.sources_note}` : ""}{"\n\n"}{cap.hashtags.join(" ")}</pre>
                {c.copy.sources_note && <p className="text-xs text-neutral-500">The sources line is added to the caption automatically because the look book asks for sources in the caption.</p>}
                <button className={btnGhost} onClick={() => { navigator.clipboard?.writeText(`${cap.text}${c.copy.sources_note ? `\n\nSources and assumptions: ${c.copy.sources_note}` : ""}\n\n${cap.hashtags.join(" ")}`); toast("Caption copied."); }}><Copy size={14} />Copy caption</button>
              </div>
            )}

            {tab === "cost" && (
              <div data-testid="cost-panel">
                <p className="text-2xl font-semibold">{inr(d.cost.carousel.inr)} <span className="text-sm font-normal text-neutral-500">({usd(d.cost.carousel.usd)}) for this carousel</span></p>
                <div className="mt-3 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="text-left text-neutral-500"><th className="py-1 pr-2">Step</th><th className="pr-2">Model</th><th className="pr-2">Tokens in/out</th><th className="text-right">₹</th></tr></thead><tbody>
                  {d.cost.carousel.rows.map((r: any) => <tr key={r.stage + r.model} className="border-t border-neutral-100"><td className="py-1.5 pr-2">{r.stage.replace("carousel.", "")}{r.calls > 1 ? ` ×${r.calls}` : ""}{r.fallback ? " (fallback)" : ""}</td><td className="pr-2">{r.model.split("/").pop()}</td><td className="pr-2 tabular-nums">{r.in_tokens}/{r.out_tokens}</td><td className="text-right tabular-nums">{inr(r.inr)}</td></tr>)}
                  <tr className="border-t border-neutral-300 font-semibold"><td className="py-1.5" colSpan={3}>This carousel</td><td className="text-right tabular-nums">{inr(d.cost.carousel.inr)}</td></tr>
                  <tr className="text-neutral-500"><td className="py-1.5" colSpan={3}>Look book ingest, one-time</td><td className="text-right tabular-nums">{inr(d.cost.ingest_one_time.inr)}</td></tr>
                  <tr className="text-neutral-500"><td className="py-1.5" colSpan={3}>Ingest amortised over {d.cost.ingest_amortised_over_carousels_so_far.carousels} carousel(s)</td><td className="text-right tabular-nums">{inr(d.cost.ingest_amortised_over_carousels_so_far.inr)}</td></tr>
                </tbody></table></div>
                <p className="mt-3 text-xs text-neutral-500">Inline text edits cost ₹0 and don't appear here. Regenerating a slide adds a small row.</p>
              </div>
            )}
          </div>
        </aside>
      </div>
          <Modal open={delOpen} onClose={() => !deleting && setDelOpen(false)} title="Delete this carousel?">
        <p className="text-sm text-neutral-600">"{c.topic}" and its slides, PDFs, PNGs and captions will be removed. This can't be undone. The look book and other carousels are not affected.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className={btnGhost} disabled={deleting} onClick={() => setDelOpen(false)}>Keep it</button>
          <button className={btnDanger} disabled={deleting} onClick={async () => { setDeleting(true); try { await api(`/api/carousels/${id}`, { method: "DELETE" }); toast("Carousel deleted."); router.push(`/brands/${c.brand_id}`); } catch (e: any) { toast(`Could not delete: ${e.message}`, "err"); setDeleting(false); } }}>{deleting ? "Deleting…" : "Delete carousel"}</button>
        </div>
      </Modal>
</Shell>
  );
}
