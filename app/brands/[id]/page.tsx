"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Sparkles, Trash2 } from "lucide-react";
import Shell from "@/components/Shell";
import { Badge, Modal, Skeleton, btnDanger, btnGhost, btnPrimary, toast } from "@/components/ui";
import { api } from "@/lib/client";

type Car = { id: number; topic: string; n_slides: number; language: string; status: string };

export default function BrandPage() {
  const id = Number(useParams<{ id: string }>().id);
  const [brand, setBrand] = useState<{ name: string } | null>(null);
  const [lookbook, setLookbook] = useState<number | null>(null);
  const [templates, setTemplates] = useState<string[]>([]);
  const [carousels, setCarousels] = useState<Car[] | null>(null);
  const [del, setDel] = useState<Car | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<any>(`/api/brands/${id}`);
      setBrand(r.brand); setCarousels(r.carousels);
      const lb = r.lookbooks.find((l: any) => l.is_active) ?? r.lookbooks[0];
      if (lb) { setLookbook(lb.id); const d = await api<any>(`/api/lookbooks/${lb.id}`); setTemplates((d.archetypes ?? []).map((a: any) => a.id)); }
    } catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (error) return <Shell><p role="alert" className="text-sm text-rose-700">{error}</p></Shell>;
  return (
    <Shell>
      <Link href="/brands" className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-900"><ArrowLeft size={15} />Brands</Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{brand?.name ?? <Skeleton className="h-8 w-48" />}</h1>
        <Link href={`/create?brand=${id}`} className={`${btnPrimary} ml-auto`}><Sparkles size={15} />Create carousel</Link>
      </div>
      <section className="mt-6">
        <h2 className="text-sm font-semibold">Templates</h2>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {templates.map((t) => <figure key={t} className="card overflow-hidden"><div className="aspect-[4/5] bg-neutral-100"><img src={`/api/lookbooks/${lookbook}/preview/${t}`} alt={`${t} template`} className="h-full w-full object-cover" /></div><figcaption className="truncate p-2 text-xs text-neutral-600">{t}</figcaption></figure>)}
        </div>
      </section>
      <section className="mt-8 pb-10">
        <h2 className="text-sm font-semibold">Your carousels</h2>
        {carousels && carousels.length === 0 && <div className="card mt-2 p-8 text-center text-sm text-neutral-500">No carousels yet. <Link className="font-medium text-indigo-700 underline" href={`/create?brand=${id}`}>Create the first one</Link>.</div>}
        <ul className="card mt-2 divide-y divide-[var(--line)]">
          {carousels?.map((c) => (
            <li key={c.id} className="flex items-center">
              <Link href={`/carousel/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3 p-3.5 hover:bg-neutral-50"><span className="min-w-0 flex-1 truncate font-medium">{c.topic}</span><Badge>{c.language}</Badge><span className="text-neutral-500">{c.n_slides} slides</span><Badge tone={c.status === "ready" ? "green" : c.status === "needs_review" || c.status === "needs_images" ? "amber" : "gray"}>{c.status.replace("_", " ")}</Badge></Link>
              <button className="mr-2 rounded-lg p-2 text-neutral-400 hover:bg-rose-50 hover:text-rose-700" aria-label={`Delete carousel: ${c.topic}`} onClick={() => setDel(c)}><Trash2 size={16} /></button>
            </li>
          ))}
        </ul>
      </section>
      <Modal open={!!del} onClose={() => setDel(null)} title="Delete this carousel?">
        <p className="text-sm text-neutral-600">&ldquo;{del?.topic}&rdquo; and its files will be deleted. This can&apos;t be undone.</p>
        <div className="mt-4 flex justify-end gap-2"><button className={btnGhost} onClick={() => setDel(null)}>Cancel</button><button className={btnDanger} onClick={async () => { const c = del!; setDel(null); try { await api(`/api/carousels/${c.id}`, { method: "DELETE" }); toast("Carousel deleted.", "info"); load(); } catch (e: any) { toast(e.message, "err"); } }}><Trash2 size={15} />Delete</button></div>
      </Modal>
    </Shell>
  );
}
