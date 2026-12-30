"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { OrgSummary, PlanId } from "@/lib/org";
import type { OrgRepository } from "@/lib/platformOverview";
import { ago } from "../live/parts";
import { Button, Card } from "../ui/primitives";

/** Every organisation on the platform: plan, usage, trial and status, with the actions to run them. */
export function PlatformConsole({ orgs, plans, repos = {} }: { orgs: OrgSummary[]; plans: { id: PlanId; name: string }[]; repos?: Record<number, OrgRepository[]> }) {
  const [q, setQ] = useState("");
  const shown = orgs.filter((o) => `${o.name} ${o.ownerLogin} ${o.slug}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-5 sm:px-6">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an organisation or owner" aria-label="Find an organisation" className="h-9 w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 text-[13px] outline-none focus:border-azure-500" />
      <Card>
        <ul className="divide-y divide-slate-100">
          {shown.map((o) => <OrgRow key={o.id} o={o} plans={plans} repos={repos[o.ownerUserId] ?? []} />)}
          {!shown.length && <li className="px-5 py-6 text-[13px] text-slate-500">No organisations{q ? " match" : " yet"}.</li>}
        </ul>
      </Card>
      <p className="text-[12px] text-slate-500">Every change here is recorded in that organisation&apos;s audit log as made by Release Steward. Repository names are shown; code, assessments and other organisation data are not.</p>
    </div>
  );
}

function OrgRow({ o, plans, repos }: { o: OrgSummary; plans: { id: PlanId; name: string }[]; repos: OrgRepository[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = async (body: Record<string, unknown>, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/platform/orgs/${o.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) setErr(b?.error ?? "Couldn't save");
    router.refresh();
  };
  const reset = async () => {
    if (!window.confirm(`Reset multi-factor authentication for ${o.ownerLogin}, the owner of ${o.name}? Only do this after confirming who they are. They set up a new authenticator app at their next login.`)) return;
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/platform/orgs/${o.id}/reset-mfa`, { method: "POST" }).catch(() => null);
    setBusy(false);
    if (!r?.ok) setErr("Couldn't reset multi-factor authentication");
    router.refresh();
  };
  /** Organisation deletion (lib/privacy): schedule, cancel, or carry out now. Each asks for the name. */
  const deletion = async (method: "POST" | "DELETE", body?: { now?: boolean }) => {
    let payload: Record<string, unknown> = {};
    if (method === "POST") {
      const typed = window.prompt(body?.now
        ? `Delete ${o.name} and all its data NOW? This can't be undone. Download its data first if the customer needs it.\n\nType the organisation's name to confirm:`
        : `Schedule ${o.name} for deletion in 14 days? It becomes read-only now and can be cancelled until then.\n\nType the organisation's name to confirm:`);
      if (typed === null) return;
      payload = { confirmName: typed, ...body };
    } else if (!window.confirm(`Cancel the deletion of ${o.name}?`)) return;
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/platform/orgs/${o.id}/deletion`, { method, headers: { "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify(payload) : undefined }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) setErr(b?.error ?? "Couldn't change the deletion");
    router.refresh();
  };
  const s = o.state;
  const stopped = repos.filter((r) => r.syncStopped);
  const status = s.deletionScheduledFor ? { t: `Deleting ${new Date(s.deletionScheduledFor).toISOString().slice(0, 10)}`, c: "bg-red-50 text-red-700" } : s.suspended ? { t: "Suspended", c: "bg-red-50 text-red-700" } : s.trialEnded ? { t: "Trial ended", c: "bg-red-50 text-red-700" } : o.plan === "trial" ? { t: `Trial · ${s.trialDaysLeft}d left`, c: "bg-amber-50 text-amber-800" } : { t: "Active", c: "bg-emerald-50 text-emerald-700" };
  return (
    <li id={`org-${o.id}`} className="scroll-mt-24 px-5 py-3.5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            <span className="font-semibold text-slate-900">{o.name}</span>
            <span className="text-slate-400">owner {o.ownerLogin}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", status.c)}>{status.t}</span>
            {stopped.length > 0 && !s.readOnly && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Sync stopped · {stopped.length} repositor{stopped.length === 1 ? "y" : "ies"}</span>}
            {o.requestedPlan && <span className="rounded-full bg-azure-50 px-2 py-0.5 text-[11px] font-medium text-azure-700 ring-1 ring-inset ring-azure-200">Requested {plans.find((p) => p.id === o.requestedPlan)?.name}</span>}
          </div>
          <div className="mt-0.5 text-[12px] text-slate-500">
            {s.plan.name} · {o.usage.repositories}/{s.plan.repositories ?? "∞"} repositories · {o.usage.members}/{s.plan.members ?? "∞"} people · created {ago(o.createdAt)}{o.lastActivityAt ? ` · last activity ${ago(o.lastActivityAt)}` : ""}
          </div>
          {err && <p className="mt-1 text-[12px] text-red-600">{err}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select value={o.plan} disabled={busy} onChange={(e) => act({ plan: e.target.value })} aria-label={`Plan for ${o.name}`} className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[12.5px]">
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {o.plan === "trial" && <Button onClick={() => act({ extendTrialDays: 14 })} disabled={busy}>Extend trial 14 days</Button>}
          <Button icon="shield" onClick={() => reset()} disabled={busy}>Reset owner MFA</Button>
          {o.status === "active" ? (
            <Button icon="x" onClick={() => act({ status: "suspended" }, `Suspend ${o.name}? Its people can still read, but nothing can be changed and syncs stop.`)} disabled={busy}>Suspend</Button>
          ) : (
            <Button icon="check" onClick={() => act({ status: "active" })} disabled={busy}>Reactivate</Button>
          )}
          <a href={`/api/platform/orgs/${o.id}/export`} className="inline-flex h-8 items-center rounded-md px-2.5 text-[12.5px] font-medium text-azure-700 ring-1 ring-inset ring-slate-300 hover:bg-azure-50">Export data</a>
          {s.deletionScheduledFor ? (
            <>
              <Button onClick={() => deletion("DELETE")} disabled={busy}>Cancel deletion</Button>
              <Button icon="x" onClick={() => deletion("POST", { now: true })} disabled={busy}>Delete now</Button>
            </>
          ) : (
            <Button icon="x" onClick={() => deletion("POST")} disabled={busy}>Delete…</Button>
          )}
        </div>
      </div>
      {repos.length > 0 && (
        <details className="group mt-2">
          <summary className="cursor-pointer select-none text-[12px] font-medium text-azure-700 hover:underline">
            <span className="group-open:hidden">Show</span><span className="hidden group-open:inline">Hide</span> {repos.length} repositor{repos.length === 1 ? "y" : "ies"}
          </summary>
          <ul className="mt-1.5 divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
            {repos.map((r) => (
              <li key={r.fullName} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[12px]">
                <span className="font-mono text-[11.5px] text-slate-800">{r.fullName}</span>
                <span className="text-slate-400">{r.private ? "private" : "public"}</span>
                <span className="text-slate-500">{r.assessments30} assessment{r.assessments30 === 1 ? "" : "s"} in 30 days</span>
                {r.syncStopped && !s.readOnly && <span className="font-medium text-amber-800">{r.syncStopped.kind === "access" ? "Sync stopped: the customer must reconnect GitHub" : "Sync stopped: see monitoring"}</span>}
                <span className="ml-auto text-slate-400">{r.lastSyncedAt ? `synced ${ago(r.lastSyncedAt)}` : "not synced yet"}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
