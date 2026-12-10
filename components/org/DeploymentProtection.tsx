"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import { UNKNOWN_GRACE_MINUTES, type ProtectionSettings } from "@/lib/deployments/decide";
import type { ReviewView } from "@/lib/deployments";
import { Icon } from "../ui/Icon";
import { Badge, Button, Card, CardHeader } from "../ui/primitives";

const STATUS: Record<ReviewView["status"], { text: string; cls: string }> = {
  waiting: { text: "Waiting", cls: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  approved: { text: "Approved", cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" },
  rejected: { text: "Rejected", cls: "bg-red-50 text-red-700 ring-red-600/20" },
  closed: { text: "Closed", cls: "bg-slate-100 text-slate-600 ring-slate-300" },
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** GitHub environments that wait for Release Steward before deploying (custom deployment protection rule). */
export function DeploymentProtection({ settings, reviews, appConfigured, appSlug, admin }: { settings: ProtectionSettings; reviews: ReviewView[]; appConfigured: boolean; appSlug: string | null; admin: boolean }) {
  const router = useRouter();
  const [envs, setEnvs] = useState(settings.environments.join(", "));
  const [unknown, setUnknown] = useState(settings.unknownChanges);
  const [hours, setHours] = useState(String(settings.maxWaitHours));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async (patch: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/deployments/protection", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) return setMsg({ ok: false, text: b?.error ?? "Couldn't save" });
    setMsg({ ok: true, text: done });
    router.refresh();
  };
  const saveDetails = () =>
    save({ environments: envs.split(",").map((e) => e.trim()).filter(Boolean), unknownChanges: unknown, maxWaitHours: Number(hours) }, "Saved.");

  return (
    <Card>
      <div id="deployments" />
      <CardHeader
        icon="shield"
        title={<span className="flex items-center gap-2">Deployment protection <Badge className={settings.enabled ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-50 text-slate-600 ring-slate-300"}>{settings.enabled ? "On" : "Off"}</Badge></span>}
        description="Let GitHub environments such as production wait for Release Steward. A deployment goes ahead once the change it deploys passes its policy gate with every required approval; Release Steward rejects it when the gate is blocked."
      />
      <div className="space-y-4 px-5 pb-5 pt-3 text-[13px] text-slate-700">
        <ol className="list-decimal space-y-1 pl-5 text-slate-600">
          <li>{appConfigured ? <>The Release Steward GitHub App{appSlug ? <> (<span className="font-mono text-[12px]">{appSlug}</span>)</> : null} needs <strong className="font-medium text-slate-800">Deployments: Read and write</strong> and the <strong className="font-medium text-slate-800">Deployment protection rule</strong> event; your GitHub organisation accepts the updated permissions once.</> : <>This needs the Release Steward GitHub App, which isn&apos;t set up on this server yet. See <Link href="/connect" className="font-medium text-azure-700 hover:underline">Connect repository</Link>.</>}</li>
          <li>In each repository on GitHub: <strong className="font-medium text-slate-800">Settings → Environments → production → Deployment protection rules</strong>, tick Release Steward and save.</li>
          <li>Turn it on here. Release Steward never deploys anything itself; it only answers GitHub.</li>
        </ol>

        {admin ? (
          <>
            <Button variant={settings.enabled ? "secondary" : "primary"} icon="shield" disabled={busy} onClick={() => save({ enabled: !settings.enabled }, settings.enabled ? "Deployment protection turned off: waiting deployments are approved on the next check." : "Deployment protection turned on.")}>
              {busy ? "Saving…" : settings.enabled ? "Turn deployment protection off" : "Turn deployment protection on"}
            </Button>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="text-[12px] font-medium text-slate-600">Environments</span>
                <input value={envs} onChange={(e) => setEnvs(e.target.value)} placeholder="All environments" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-[13px] focus:border-azure-400 focus:outline-none focus:ring-2 focus:ring-azure-100" />
                <span className="mt-1 block text-[11.5px] text-slate-500">Comma-separated, e.g. production, staging. Empty = every environment that uses the rule.</span>
              </label>
              <label className="block">
                <span className="text-[12px] font-medium text-slate-600">Commits Release Steward can&apos;t match</span>
                <select value={unknown} onChange={(e) => setUnknown(e.target.value as "reject" | "approve")} className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-[13px] focus:border-azure-400 focus:outline-none focus:ring-2 focus:ring-azure-100">
                  <option value="reject">Reject (recommended)</option>
                  <option value="approve">Approve</option>
                </select>
                <span className="mt-1 block text-[11.5px] text-slate-500">After a {UNKNOWN_GRACE_MINUTES}-minute wait for a sync. Matches are a release tag, a pull request&apos;s head or merge commit, or a commit inside a release.</span>
              </label>
              <label className="block">
                <span className="text-[12px] font-medium text-slate-600">Wait for approvals up to (hours)</span>
                <input value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-[13px] focus:border-azure-400 focus:outline-none focus:ring-2 focus:ring-azure-100" />
                <span className="mt-1 block text-[11.5px] text-slate-500">Then the deployment is rejected. GitHub&apos;s limit is 720 (30 days).</span>
              </label>
            </div>
            <Button icon="check" disabled={busy} onClick={saveDetails}>Save settings</Button>
          </>
        ) : (
          <p className="text-[12px] text-slate-500">Only admins can change this.{settings.enabled ? ` Protected: ${settings.environments.length ? settings.environments.join(", ") : "every environment that uses the rule"}.` : ""}</p>
        )}
        {msg && <p role="status" className={cn("rounded-md px-3 py-2 ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}

        <div>
          <h4 className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">Recent deployments</h4>
          {reviews.length ? (
            <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200/80">
              {reviews.map((r) => (
                <li key={r.id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", STATUS[r.status].cls)}>{STATUS[r.status].text}</span>
                    <span className="font-medium text-navy-900">{r.change ? <Link href={r.change.href} className="hover:underline">{r.change.label}</Link> : r.ref ?? r.sha?.slice(0, 7) ?? "Unknown commit"}</span>
                    <span className="text-slate-500">to {r.environment} · {r.repository}</span>
                    <a href={r.runUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-medium text-azure-700 hover:underline">Run <Icon name="external" className="inline h-3 w-3" /></a>
                    <span className="ml-auto text-[11.5px] text-slate-400">{when(r.decidedAt ?? r.requestedAt)}</span>
                  </div>
                  {r.reason && <p className="mt-1 text-[12px] text-slate-600">{r.reason}</p>}
                  {r.responseError && <p className="mt-1 text-[12px] text-red-600">Couldn&apos;t answer GitHub: {r.responseError}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[12.5px] text-slate-500">None yet. They appear here when a protected environment asks Release Steward.</p>
          )}
        </div>
      </div>
    </Card>
  );
}
