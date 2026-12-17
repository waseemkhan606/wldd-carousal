"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, Terminal } from "lucide-react";
import Shell from "@/components/Shell";
import { Badge, Skeleton } from "@/components/ui";
import { api } from "@/lib/client";

type Pkg = { slug: string; name: string; version: number; templates: number; fidelity: number | null; minTemplate: number | null; perTemplate: Record<string, number>; problems: string[]; brandId: number | null; lookbookId: number | null; threshold: number; passes: boolean; weak: string[] };

export default function Admin() {
  const [data, setData] = useState<{ packages: Pkg[] } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<any>("/api/admin/packages").then(setData).catch((e) => setErr(e.message)); }, []);
  return (
    <Shell>
      <div className="flex items-center gap-3"><h1 className="text-2xl font-semibold">Admin: brand packages</h1><Link href="/admin/new" className="ml-auto rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white">New brand</Link></div>
      <p className="mt-0.5 text-sm text-neutral-500">Each brand is its own package in <code>brands/</code>, with its own templates and rules. Opens without a login because it only runs on your machine. Add a brand with "New brand" (look book + brief, then choose templates), fix templates here, then commit and push.</p>
      {err && <p role="alert" className="mt-4 text-sm text-rose-700">{err}</p>}
      {!data && !err && <Skeleton className="mt-6 h-40" />}
      {data && (
        <>
          <section className="mt-6 space-y-3" data-testid="packages">
            {data.packages.length === 0 && <div className="card p-6 text-sm text-neutral-500">No packages yet. Run <code>pnpm brand ingest &quot;Brand name&quot; file.pdf</code>.</div>}
            {data.packages.map((p) => (
              <div key={p.slug} className="card p-4" data-testid="package-card">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold">{p.name}</h2><Badge>v{p.version}</Badge>
                  {p.passes ? <Badge tone="green"><CheckCircle2 size={12} className="mr-1 inline" />passes {p.threshold}</Badge> : <Badge tone="amber"><AlertTriangle size={12} className="mr-1 inline" />below {p.threshold}</Badge>}
                  <span className="text-xs text-neutral-500">{p.templates} templates · average {p.fidelity ?? "?"} · weakest {p.minTemplate ?? "?"}</span>
                  {p.brandId && <Link href={`/admin/brands/${p.brandId}`} className="ml-auto rounded-lg bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white">Open templates</Link>}
                </div>
                {p.problems.length > 0 && <ul role="alert" className="mt-2 list-disc pl-5 text-sm text-rose-700">{p.problems.map((x) => <li key={x}>{x}</li>)}<li>Not loaded by the app until fixed.</li></ul>}
                <div className="mt-3 flex flex-wrap gap-2">{Object.entries(p.perTemplate).map(([k, v]) => <span key={k} className={`rounded-md px-2 py-1 text-xs ring-1 ${v < p.threshold ? "bg-amber-50 text-amber-900 ring-amber-300" : "bg-emerald-50 text-emerald-900 ring-emerald-200"}`}>{k} · {v}</span>)}</div>
              </div>
            ))}
          </section>
          <section className="mt-8 rounded-xl bg-neutral-50 p-4 text-sm text-neutral-700">
            <h2 className="flex items-center gap-1.5 font-semibold"><Terminal size={15} />Commands</h2>
            <pre className="mt-2 overflow-x-auto text-xs leading-6">{`pnpm brand ingest "Brand name" file.pdf   read a look book and write its package to brands/ (costs model credit)
pnpm brand check [slug]                   fidelity per template, against the PDF
pnpm brand verify                         fail if any package is incomplete or below its threshold
pnpm brand rebuild <slug>                 rebuild a package's templates from its PDF
pnpm brand list                           brands and scores`}</pre>
          </section>
        </>
      )}
    </Shell>
  );
}
