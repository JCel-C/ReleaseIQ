"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Download all the organisation's data; delete the organisation (owner) or cancel a deletion (admins). */
export function DataRights({ orgName, admin, owner, deletionAt, graceDays }: { orgName: string; admin: boolean; owner: boolean; deletionAt: string | null; graceDays: number }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async (method: "POST" | "DELETE", body?: unknown) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/org/deletion", { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string; warning?: string | null; deletion?: { warning?: string | null } } | null;
    setBusy(false);
    if (!r?.ok) return setMsg({ ok: false, text: b?.error ?? "Couldn't save" });
    const warning = b?.warning ?? b?.deletion?.warning;
    setMsg({ ok: true, text: method === "POST" ? `Deletion scheduled.${warning ? ` Note: ${warning}. Cancel the renewal in Manage billing.` : ""}` : "Deletion cancelled. Everything works as before." });
    setConfirming(false);
    setTyped("");
    router.refresh();
  };

  return (
    <Card>
      <CardHeader icon="database" title="Your data" description="Download everything your organisation has in Release Steward, or delete the organisation and all its data." />
      <div className="space-y-4 px-5 pb-5 text-[13px] text-slate-700">
        {msg && <p role="status" className={cn("rounded-md px-3 py-2 ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}
        {deletionAt && (
          <div className="flex flex-wrap items-start gap-3 rounded-lg bg-red-50 px-4 py-3 text-red-900 ring-1 ring-inset ring-red-200">
            <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="flex-1">
              <strong>{orgName} will be deleted on {longDate(deletionAt)}.</strong> Until then the organisation is read-only. Download your data before that date; afterwards it can&apos;t be recovered.
            </p>
            {admin && <Button disabled={busy} onClick={() => send("DELETE")}>Cancel deletion</Button>}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl">A ZIP file with every record (releases, assessments, approvals, policies, team, settings, connectors and the full audit log) as JSON, plus a manifest of SHA-256 checksums. Secrets and sign-in sessions are left out.</p>
          {admin ? <a href="/api/org/export" className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium text-azure-700 ring-1 ring-inset ring-azure-200 hover:bg-azure-50"><Icon name="download" className="h-4 w-4" />Download all data</a> : <span className="text-[12px] text-slate-500">Admins can download it.</span>}
        </div>
        {!deletionAt && (
          <div className="border-t border-slate-100 pt-4">
            {!confirming ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="max-w-xl">Deleting the organisation removes all of its data, its people&apos;s accounts and its GitHub webhooks, and ends any subscription. You have {graceDays} days to change your mind.</p>
                {owner ? <Button icon="x" onClick={() => setConfirming(true)}>Delete organisation…</Button> : <span className="text-[12px] text-slate-500">Only the owner can delete the organisation.</span>}
              </div>
            ) : (
              <form className="space-y-3 rounded-lg bg-red-50/60 p-4 ring-1 ring-inset ring-red-200" onSubmit={(e) => { e.preventDefault(); send("POST", { confirmName: typed }); }}>
                <p className="text-red-900">
                  <strong>This deletes {orgName} and everything in it</strong> on {longDate(new Date(Date.now() + graceDays * 86400_000).toISOString())}. Until then the organisation is read-only and an admin can cancel. Download your data first if you need it.
                </p>
                <label className="block">
                  <span className="text-[12.5px] font-medium text-slate-700">Type <span className="font-mono">{orgName}</span> to confirm</span>
                  <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus className="mt-1 h-9 w-full max-w-sm rounded-md border border-slate-300 bg-white px-2.5 outline-none focus:border-red-500" />
                </label>
                <div className="flex gap-2">
                  <Button type="submit" variant="primary" disabled={busy || typed.trim() !== orgName}>Schedule deletion</Button>
                  <Button type="button" onClick={() => { setConfirming(false); setTyped(""); }}>Keep the organisation</Button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
