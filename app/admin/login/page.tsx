"use client";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { btnPrimary, input } from "@/components/ui";

export default function AdminLogin() {
  const [pw, setPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const r = await fetch("/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
    if (r.ok) { window.location.href = "/admin"; return; }
    setErr((await r.json().catch(() => ({}))).error ?? "Could not sign in."); setBusy(false);
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <form onSubmit={go} className="card space-y-4 p-6">
        <h1 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck size={18} />Admin</h1>
        <p className="text-sm text-neutral-500">Brand templates. Enter the admin password (separate from the normal access token).</p>
        <input className={input} type="password" autoFocus autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Admin password" />
        {err && <p role="alert" className="text-sm text-rose-700">{err}</p>}
        <button className={`${btnPrimary} w-full`} disabled={!pw || busy}>{busy ? "Checking…" : "Enter"}</button>
      </form>
    </main>
  );
}
