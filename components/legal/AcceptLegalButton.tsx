"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function AcceptLegalButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/legal/accept", { method: "POST" }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't save that. Please try again.");
    router.refresh();
  };
  return (
    <span className="ml-auto flex items-center gap-2">
      {err && <span className="text-[12px] text-rose-700">{err}</span>}
      <button type="button" onClick={accept} disabled={busy} className="inline-flex h-8 items-center rounded-lg bg-gradient-to-r from-azure-600 to-[#0a4fb0] px-3 text-[12.5px] font-semibold text-white shadow-sm hover:-translate-y-px disabled:opacity-60">
        {busy ? "Saving…" : "I accept for my organisation"}
      </button>
    </span>
  );
}
