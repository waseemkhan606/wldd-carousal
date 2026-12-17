"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import Shell from "@/components/Shell";
import { EmptyState, Skeleton, btnPrimary } from "@/components/ui";
import { api } from "@/lib/client";

type BrandRow = { id: number; name: string; handle: string; active_lookbook_id: number | null; carousels: number; palette: string[] };

export default function Brands() {
  const [brands, setBrands] = useState<BrandRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api<{ brands: BrandRow[] }>("/api/brands").then((r) => setBrands(r.brands.filter((b) => b.active_lookbook_id))).catch((e) => setError(e.message)); }, []);
  return (
    <Shell>
      <div><h1 className="text-2xl font-semibold">Brands</h1><p className="mt-0.5 text-sm text-neutral-500">Pick a brand and create a carousel in its exact look.</p></div>
      {error && <p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}
      {!brands && !error && <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>}
      {brands && brands.length === 0 && <div className="mt-8"><EmptyState icon={<Sparkles size={24} />} title="No brands available yet">Brands are added by the admin. Check back soon.</EmptyState></div>}
      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {brands?.map((b) => (
          <div key={b.id} className="card card-hover overflow-hidden" data-testid="brand-card">
            <Link href={`/brands/${b.id}`} className="block">
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-neutral-100">
                <img src={`/api/lookbooks/${b.active_lookbook_id}/thumb`} alt="" className="h-full w-full object-cover object-top" />
                {b.palette.length > 0 && <div className="absolute inset-x-0 bottom-0 flex h-2">{b.palette.map((h) => <span key={h} className="flex-1" style={{ background: h }} />)}</div>}
              </div>
              <div className="p-4"><h2 className="truncate text-base font-semibold">{b.name}</h2><p className="mt-1 text-xs text-neutral-500">{b.carousels} carousel{b.carousels === 1 ? "" : "s"}</p></div>
            </Link>
            <div className="border-t border-[var(--line)] p-3"><Link href={`/create?brand=${b.id}`} className={`${btnPrimary} w-full`}><Sparkles size={15} />Create carousel</Link></div>
          </div>
        ))}
      </div>
    </Shell>
  );
}
