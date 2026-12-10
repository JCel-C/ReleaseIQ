"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import type { RiskLevel } from "@/lib/types";
import type { ChangeLink, PlanItem, PlanSummary, Readiness, ReadinessReason, Verdict } from "@/lib/readiness/types";
import { PLAN_KIND_LABEL } from "@/lib/workitems/planParse";
import type { TrackerKind } from "@/lib/workitems/refs";
import { GateBadge } from "../governance/parts";
import { DecisionBadge } from "../live/parts";
import { RiskBadge } from "../release/badges";
import { Icon, type IconName } from "../ui/Icon";
import { Button, Card, CardHeader, Progress } from "../ui/primitives";

const TRACKER: Record<TrackerKind, string> = { jira: "Jira", azure: "Azure DevOps" };
const VERDICT: Record<Verdict, { cls: string; icon: IconName }> = {
  Ready: { cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/25", icon: "checkCircle" },
  "At risk": { cls: "bg-amber-50 text-amber-800 ring-amber-600/25", icon: "alert" },
  "Not ready": { cls: "bg-red-50 text-red-700 ring-red-600/25", icon: "block" },
  Done: { cls: "bg-slate-100 text-slate-700 ring-slate-300", icon: "check" },
  "No items": { cls: "bg-slate-50 text-slate-600 ring-slate-300", icon: "clock" },
};
const SEVERITY: Record<ReadinessReason["severity"], { cls: string; icon: IconName; label: string }> = {
  blocker: { cls: "text-red-600", icon: "block", label: "Blocking" },
  warning: { cls: "text-amber-600", icon: "alert", label: "To resolve" },
  note: { cls: "text-slate-400", icon: "help", label: "Worth knowing" },
};
const STATUS: Record<PlanItem["statusCategory"], string> = { todo: "bg-slate-100 text-slate-600", doing: "bg-azure-50 text-azure-700", done: "bg-emerald-50 text-emerald-700" };
const CHANGE_STATE: Record<ChangeLink["state"], string> = { open: "Open", merged: "Merged", released: "Released", closed: "Closed" };

const fmtDay = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : null);
const dates = (p: PlanSummary) => {
  const s = fmtDay(p.startDate);
  const e = fmtDay(p.endDate);
  return s && e ? `${s} – ${e}` : e ? `${p.kind === "version" ? "Release" : "Ends"} ${e}` : s ? `From ${s}` : "No dates";
};
export const planHref = (id: string) => `/readiness?plan=${encodeURIComponent(id)}`;

export interface ReadinessData {
  mode: "live" | "demo";
  plans: PlanSummary[];
  selected: Readiness | null;
  connectors: TrackerKind[];
  admin: boolean;
}

export function ReadinessView({ data }: { data: ReadinessData }) {
  const { plans, selected, mode, connectors } = data;
  if (mode === "live" && !connectors.length) return <NoConnector admin={data.admin} />;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
      <PlanList plans={plans} selected={selected?.plan.id ?? null} mode={mode} />
      <div className="min-w-0 space-y-5">
        {selected ? <PlanDetail r={selected} mode={mode} /> : <NoPlans mode={mode} />}
      </div>
    </div>
  );
}

function NoConnector({ admin }: { admin: boolean }) {
  return (
    <Card className="p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-azure-50 text-azure-700 ring-1 ring-inset ring-azure-100"><Icon name="calendar" className="h-4 w-4" /></span>
        <div>
          <h3 className="text-[15px] font-semibold text-navy-900">Connect Jira or Azure DevOps</h3>
          <p className="mt-1 max-w-2xl text-[13px] text-slate-600">
            Release readiness shows each sprint, fix version and iteration with the pull requests and releases that carry its work: their risk, policy gates, approvals and tests. It needs a work item connector.
          </p>
          {admin ? (
            <Link href="/connectors" className="mt-3 inline-flex text-[13px] font-semibold text-azure-700 hover:underline">Add a connector →</Link>
          ) : (
            <p className="mt-3 text-[13px] text-slate-500">A workspace admin can add one on the Connectors page.</p>
          )}
        </div>
      </div>
    </Card>
  );
}

function RefreshButton({ planId, auto }: { planId?: string; auto?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ran = useRef(false);
  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/readiness/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(planId ? { plan: planId } : {}) });
      const body = (await res.json().catch(() => ({}))) as { error?: string; errors?: string[]; items?: number | null };
      if (!res.ok) setMsg(body.error ?? "Couldn't refresh");
      else if (body.errors?.length) setMsg(body.errors.join(" "));
      router.refresh();
    } catch {
      setMsg("Couldn't reach Release Steward");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (auto && !ran.current) {
      ran.current = true;
      void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button icon="refresh" onClick={run} disabled={busy}>{busy ? "Refreshing…" : "Refresh"}</Button>
      {msg && <p className="max-w-xs text-right text-[11.5px] text-red-600">{msg}</p>}
    </div>
  );
}

function PlanList({ plans, selected, mode }: { plans: PlanSummary[]; selected: string | null; mode: "live" | "demo" }) {
  const groups: [string, PlanSummary[]][] = [
    ["Active", plans.filter((p) => p.state === "active")],
    ["Upcoming", plans.filter((p) => p.state === "future")],
    ["Recently closed", plans.filter((p) => p.state === "closed")],
  ];
  return (
    <Card className="self-start">
      <CardHeader icon="calendar" title="Sprints and versions" description={plans.length ? `${plans.length} from your trackers` : "None found yet"} action={mode === "live" ? <RefreshButton /> : undefined} />
      {plans.length ? (
        <div className="riq-stagger divide-y divide-slate-100">
          {groups.filter(([, ps]) => ps.length).map(([label, ps]) => (
            <div key={label} className="py-2">
              <p className="px-5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
              <ul>
                {ps.map((p) => (
                  <li key={p.id}>
                    <Link href={planHref(p.id)} scroll={false} className={cn("riq-lift mx-2 flex items-start justify-between gap-2 rounded-xl px-3 py-2 transition-colors", selected === p.id ? "bg-gradient-to-r from-azure-50 to-white ring-1 ring-inset ring-azure-200" : "hover:bg-slate-50")}>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium text-navy-900">{p.name}</span>
                        <span className="block text-[11.5px] text-slate-500">{PLAN_KIND_LABEL[p.kind]} · {TRACKER[p.tracker]}{p.project ? ` · ${p.project}` : ""}</span>
                      </span>
                      <span className="shrink-0 text-right text-[11px] text-slate-500">
                        <span className="block">{dates(p)}</span>
                        <span className="block tabular-nums">{p.items} item{p.items === 1 ? "" : "s"}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="px-5 py-4 text-[13px] text-slate-600">
          Sprints and fix versions appear once Release Steward has seen work items in them: reference a key (PAY-123, AB#123) in a pull request and sync, or press Refresh to list your projects&apos; versions and iterations.
        </p>
      )}
    </Card>
  );
}

function NoPlans({ mode }: { mode: "live" | "demo" }) {
  return (
    <Card className="p-6 text-[13px] text-slate-600">
      {mode === "live" ? "Choose a sprint or version on the left, or press Refresh to look for them in your trackers." : "Choose a sprint or version."}
    </Card>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200/80 bg-white/70 px-4 py-3">
      <p className="text-[11.5px] font-medium text-slate-500">{label}</p>
      <p className={cn("mt-0.5 text-[22px] font-bold tabular-nums tracking-tight text-navy-900", tone)}>{value}</p>
      {hint && <p className="text-[11.5px] text-slate-500">{hint}</p>}
    </div>
  );
}

function PlanDetail({ r, mode }: { r: Readiness; mode: "live" | "demo" }) {
  const p = r.plan;
  const v = VERDICT[r.verdict];
  const days =
    r.daysLeft === null || p.state === "closed" ? null
    : r.daysLeft < 0 ? `${-r.daysLeft} day${r.daysLeft === -1 ? "" : "s"} overdue`
    : r.daysLeft === 0 ? "Last day today"
    : `${r.daysLeft} day${r.daysLeft === 1 ? "" : "s"} left`;
  const autoRefresh = mode === "live" && !p.membersFetchedAt;
  return (
    <>
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-slate-500">
              {PLAN_KIND_LABEL[p.kind]} · {TRACKER[p.tracker]}{p.project ? ` · ${p.project}` : ""} · {dates(p)}{days ? ` · ${days}` : ""}
            </p>
            <h2 className="mt-1 flex flex-wrap items-center gap-2 text-[22px] font-bold tracking-tight text-navy-900">
              {p.name}
              {p.url && (
                <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-azure-700 hover:text-azure-800" title={`Open in ${TRACKER[p.tracker]}`}>
                  <Icon name="external" className="h-4 w-4" />
                </a>
              )}
            </h2>
            <p className="mt-1.5 max-w-2xl text-[13px] text-slate-600">{r.summary}</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold ring-1 ring-inset", v.cls)}>
              <Icon name={v.icon} className="h-4 w-4" />
              {r.verdict}
            </span>
            {mode === "live" && <RefreshButton planId={p.id} auto={autoRefresh} />}
          </div>
        </div>
        <div className="mt-4">
          <div className="flex items-center justify-between text-[12px] text-slate-500">
            <span>{r.progress.done} of {r.progress.total} items done</span>
            <span className="tabular-nums">{r.progress.pct}%</span>
          </div>
          <Progress value={r.progress.pct} className="mt-1.5" tone={r.verdict === "Not ready" ? "bg-red-500" : r.verdict === "At risk" ? "bg-amber-400" : "bg-emerald-500"} />
        </div>
        <div className="riq-stagger mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Open changes" value={r.code.openChanges} hint={`${r.code.merged} merged, ${r.code.released} released`} />
          <Stat label="Blocked gates" value={r.code.blocked} tone={r.code.blocked ? "text-red-600" : undefined} hint={r.code.needsAction ? `${r.code.needsAction} need action` : "Policy gates"} />
          <Stat label="Pending approvals" value={r.code.pendingApprovals} tone={r.code.pendingApprovals ? "text-amber-600" : undefined} />
          <Stat label="Highest risk" value={r.highestRisk?.riskScore ?? "–"} hint={r.highestRisk ? r.highestRisk.label : "No open changes"} tone={r.highestRisk?.riskLevel === "Critical" || r.highestRisk?.riskLevel === "High" ? "text-orange-600" : undefined} />
        </div>
      </Card>

      {r.reasons.length > 0 && (
        <Card>
          <CardHeader icon="flag" title="What stands between this and release" description="From the linked changes' gates, approvals, risk and tests, and the plan's dates" />
          <ul className="divide-y divide-slate-100">
            {r.reasons.map((x, i) => {
              const s = SEVERITY[x.severity];
              return (
                <li key={i} className="flex items-start gap-2.5 px-5 py-3">
                  <Icon name={s.icon} className={cn("mt-0.5 h-4 w-4 shrink-0", s.cls)} />
                  <div className="min-w-0 text-[13px]">
                    <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{s.label}</span>
                    <span className="text-slate-700">{x.text}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader icon="layers" title="Work items" description={`${r.progress.total} in this ${PLAN_KIND_LABEL[p.kind].toLowerCase()} · ${r.code.itemsWithCode} with linked pull requests`} />
        {r.items.length ? (
          <ul className="divide-y divide-slate-100">{r.items.map((i) => <ItemRow key={i.key} i={i} />)}</ul>
        ) : (
          <p className="px-5 py-4 text-[13px] text-slate-600">{mode === "live" ? (autoRefresh ? "Listing the items from the tracker…" : "No items found in this plan.") : "No items."}</p>
        )}
      </Card>

      {r.releases.length > 0 && (
        <Card>
          <CardHeader icon="rocket" title="Releases" description="Releases that shipped this work, or are named like this version" />
          <ul className="divide-y divide-slate-100">{r.releases.map((c) => <li key={c.href} className="px-5 py-3"><ChangeRow c={c} /></li>)}</ul>
        </Card>
      )}
    </>
  );
}

function ItemRow({ i }: { i: PlanItem }) {
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <a href={i.url} target="_blank" rel="noopener noreferrer" className="font-mono text-[12px] font-semibold text-azure-700 hover:underline">{i.label}</a>
        <span className="min-w-0 flex-1 truncate text-[13px] text-slate-800">{i.title}</span>
        <span className="text-[11px] text-slate-400">{i.type}</span>
        <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[i.statusCategory])}>{i.status}</span>
      </div>
      {i.changes.length > 0 ? (
        <div className="mt-2 space-y-1.5 border-l-2 border-azure-100 pl-3">{i.changes.map((c) => <ChangeRow key={c.href} c={c} />)}</div>
      ) : i.statusCategory !== "todo" && i.level !== "epic" && i.level !== "feature" ? (
        <p className="mt-1 text-[11.5px] text-slate-400">No linked pull request</p>
      ) : null}
    </li>
  );
}

function ChangeRow({ c }: { c: ChangeLink }) {
  const internal = c.href.startsWith("/");
  const label = <span className="font-medium text-navy-900">{c.label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
      {internal ? <Link href={c.href} className="hover:underline">{label}</Link> : <a href={c.href} target="_blank" rel="noopener noreferrer" className="hover:underline">{label}</a>}
      <span className="text-slate-500">{c.repository}</span>
      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">{CHANGE_STATE[c.state]}</span>
      {c.release && <Link href={c.release.href} className="text-[11.5px] text-slate-500 hover:underline">in {c.release.label}</Link>}
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        {c.riskLevel && c.riskScore !== null && <RiskBadge level={c.riskLevel as RiskLevel} score={c.riskScore} />}
        {c.state === "open" && c.decision && <DecisionBadge decision={c.decision} />}
        {c.gate && <GateBadge status={c.gate} />}
        {c.pendingApprovals > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">{c.pendingApprovals} approval{c.pendingApprovals === 1 ? "" : "s"} pending</span>}
        {(c.testsFailed ?? 0) > 0 && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 ring-1 ring-inset ring-red-600/20">{c.testsFailed} failing test{c.testsFailed === 1 ? "" : "s"}</span>}
      </span>
    </div>
  );
}
