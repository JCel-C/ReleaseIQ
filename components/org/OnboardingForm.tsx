"use client";

import { useState } from "react";

export function OnboardingForm({ suggestion }: { suggestion: string }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/org", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (!r?.ok) {
      setBusy(false);
      return setErr(b?.error ?? "Couldn't create the organisation");
    }
    window.location.href = "/connect";
  };
  return (
    <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label className="block">
        <span className="text-[12.5px] font-medium text-slate-700">Organisation name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={suggestion || "e.g. Contoso Bank"} autoFocus className="mt-1 h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-[15px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100" />
      </label>
      {err && <p role="alert" className="text-[13px] text-red-600">{err}</p>}
      <button type="submit" disabled={busy || name.trim().length < 2} className="inline-flex h-11 w-full items-center justify-center rounded-md bg-azure-600 px-4 text-[15px] font-medium text-white hover:bg-azure-700 disabled:opacity-50">{busy ? "Creating…" : "Create organisation and start trial"}</button>
      <p className="text-[12px] text-slate-500">Next you&apos;ll connect your GitHub repositories.</p>
    </form>
  );
}
