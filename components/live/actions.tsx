"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { Icon } from "../ui/Icon";
import { Button } from "../ui/primitives";

/** Trigger an immediate live sync of one or all repositories. */
export function SyncNowButton({ repositoryIds, label = "Sync now" }: { repositoryIds: number[]; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setMsg(null);
    const errors: string[] = [];
    for (const id of repositoryIds) {
      const r = await fetch(`/api/repositories/${id}/sync`, { method: "POST" }).catch(() => null);
      if (!r?.ok) errors.push(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't sync");
    }
    setBusy(false);
    const why = [...new Set(errors)];
    setMsg(!errors.length ? "Synced" : why.length === 1 ? why[0] : `${errors.length} repositories didn't sync: ${why[0]}`);
    router.refresh();
    setTimeout(() => setMsg(null), errors.length ? 12000 : 4000);
  };
  return (
    <span className="inline-flex items-center gap-2">
      {msg && <span role="status" className="max-w-xs text-[12px] text-slate-500">{msg}</span>}
      <Button icon="refresh" onClick={run} disabled={busy || !repositoryIds.length}>{busy ? "Syncing…" : label}</Button>
    </span>
  );
}

const FORMATS = [
  { format: "executive-brief", as: "html", label: "Executive brief", hint: "One page for the CTO", icon: "file" },
  { format: "cab-packet", as: "html", label: "CAB packet", hint: "Change Advisory Board record", icon: "users" },
  { format: "email", as: "eml", label: "Email summary (.eml)", hint: "Opens in Outlook", icon: "send" },
  { format: "pr-comment", as: "md", label: "PR comment (Markdown)", hint: "What Release Steward posts on the PR", icon: "git" },
  { format: "evidence-pack", as: "zip", label: "Audit evidence pack (.zip)", hint: "All documents + SHA-256 manifest", icon: "shield" },
] as const;

/** Download menu for the five Assessment Delivery formats. */
export function DownloadMenu({ base }: { base: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div ref={ref} className="relative">
      <Button variant="primary" icon="download" onClick={() => setOpen((o) => !o)}>Documents</Button>
      {open && (
        <div className="absolute right-0 z-40 mt-1.5 w-72 overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-200">
          {FORMATS.map((f) => (
            <a key={f.format} href={`${base}?format=${f.format}&as=${f.as}`} target={f.as === "html" ? "_blank" : undefined} rel="noreferrer" className={cn("flex items-start gap-2.5 px-3.5 py-2.5 text-[13px] hover:bg-slate-50")} onClick={() => setOpen(false)}>
              <Icon name={f.icon} className="mt-0.5 h-3.5 w-3.5 text-slate-400" />
              <span>
                <span className="block font-medium text-slate-900">{f.label}</span>
                <span className="block text-[11px] text-slate-500">{f.hint}</span>
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
