"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { Organization, OrgState, Plan } from "@/lib/org";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader, Progress } from "../ui/primitives";

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/** The organisation's name, plan, usage against its limits, trial, and plan requests. */
export function OrganisationView({ org, state, plans, admin }: { org: Organization; state: OrgState; plans: Plan[]; admin: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(org.name);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (url: string, method: "PATCH" | "POST", body: unknown, ok: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    setMsg(r?.ok ? { ok: true, text: ok } : { ok: false, text: b?.error ?? "Couldn't save" });
    router.refresh();
  };

  const usage = [
    { label: "Repositories", used: state.usage.repositories, limit: state.plan.repositories },
    { label: "People", used: state.usage.members, limit: state.plan.members },
  ];
  return (
    <div className="mx-auto max-w-[1100px] space-y-5 px-4 py-5 sm:px-6">
      {msg && <p role="status" className={cn("rounded-md px-3 py-2 text-[13px] ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon="target" title="Plan" description={state.plan.summary} action={<span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", state.readOnly ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}>{state.suspended ? "Suspended" : state.trialEnded ? "Trial ended" : state.plan.name}</span>} />
          <div className="space-y-4 px-5 pb-5 text-[13px]">
            {org.plan === "trial" && org.trialEndsAt && (
              <p className={cn(state.trialEnded ? "text-red-700" : "text-slate-700")}>
                {state.trialEnded ? `Your free trial ended on ${fmtDate(org.trialEndsAt)}. Your data is kept; choose a plan to keep making changes.` : `Free trial: ${state.trialDaysLeft} day${state.trialDaysLeft === 1 ? "" : "s"} left (until ${fmtDate(org.trialEndsAt)}).`}
              </p>
            )}
            {state.suspended && <p className="text-red-700">{state.reason}</p>}
            {usage.map((u) => (
              <div key={u.label}>
                <div className="mb-1 flex justify-between text-[12.5px]"><span className="font-medium text-slate-700">{u.label}</span><span className="tabular-nums text-slate-500">{u.used} of {u.limit ?? "unlimited"}</span></div>
                {u.limit !== null && <Progress value={Math.min(100, (u.used / u.limit) * 100)} tone={u.used >= u.limit ? "bg-red-500" : u.used / u.limit > 0.8 ? "bg-amber-500" : "bg-azure-600"} />}
              </div>
            ))}
            {org.requestedPlan && <p className="flex items-start gap-1.5 rounded-md bg-azure-50 px-3 py-2 text-azure-800 ring-1 ring-inset ring-azure-200"><Icon name="check" className="mt-0.5 h-3.5 w-3.5" />You asked for the {plans.find((p) => p.id === org.requestedPlan)?.name} plan{org.requestedBy ? ` (${org.requestedBy})` : ""}. ReleaseIQ will be in touch to set it up.</p>}
          </div>
        </Card>
        <Card>
          <CardHeader icon="settings" title="Organisation" description="Everything your organisation adds is only visible to its members." />
          <form className="space-y-3 px-5 pb-5 text-[13px]" onSubmit={(e) => { e.preventDefault(); send("/api/org", "PATCH", { name }, "Name saved."); }}>
            <label className="block">
              <span className="text-[12.5px] font-medium text-slate-700">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} disabled={!admin} className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500 disabled:bg-slate-50" />
            </label>
            <p className="text-[12px] text-slate-500">Short name: <span className="font-mono">{org.slug}</span> · created {fmtDate(org.createdAt)}</p>
            {admin && <Button type="submit" variant="primary" disabled={busy || name.trim() === org.name || name.trim().length < 2}>Save name</Button>}
          </form>
        </Card>
      </div>
      <Card>
        <CardHeader icon="layers" title="Plans" description={admin ? "Ask for a plan and ReleaseIQ will set it up and invoice you. Your data stays as it is." : "Only admins can ask for a plan."} />
        <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((p) => {
            const current = p.id === org.plan;
            return (
              <div key={p.id} className={cn("riq-lift flex flex-col rounded-lg p-4 ring-1 hover:ring-azure-300", current ? "bg-azure-50/60 ring-azure-300" : "ring-slate-200")}>
                <div className="flex items-center justify-between"><span className="text-[14px] font-semibold text-slate-900">{p.name}</span>{current && <span className="rounded-full bg-azure-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">Current</span>}</div>
                <p className="mt-1 flex-1 text-[12.5px] leading-relaxed text-slate-600">{p.summary}</p>
                <p className="mt-2 text-[12px] text-slate-700">{p.repositories ?? "Unlimited"} repositories · {p.members ?? "Unlimited"} people</p>
                {admin && p.id !== "trial" && !current && (
                  <Button className="mt-3" variant={org.requestedPlan === p.id ? "secondary" : "primary"} disabled={busy || org.requestedPlan === p.id} onClick={() => send("/api/org/request", "POST", { plan: p.id }, `Thanks. We've sent your request for the ${p.name} plan to ReleaseIQ.`)}>
                    {org.requestedPlan === p.id ? "Requested" : `Request ${p.name}`}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
