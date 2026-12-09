"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { analyze } from "@/lib/ai";
import { checkTone, cn, recTone, riskTone } from "@/lib/format";
import type { PolicyCheck, Release, ReleaseStatus, TimelineEvent } from "@/lib/types";
import { RiskGauge } from "../charts/RiskGauge";
import { ImpactGraph } from "../release/ImpactGraph";
import { DowntimeCard, MethodologyCard } from "../insights/InsightCards";
import { LinkedWorkCard } from "../insights/LinkedWorkCard";
import { PipelinesCard } from "../insights/PipelinesCard";
import { TestsCard } from "../insights/TestsCard";
import { demoInsights } from "@/lib/demoInsights";
import { SimilarReleases } from "../release/SimilarReleases";
import { CheckIcon, RecommendationBadge, RiskBadge, StatusBadge } from "../release/badges";
import { Command, CommandBar, PageHeader } from "../shell/PageHeader";
import { Icon, type IconName } from "../ui/Icon";
import { Avatar, Badge, Button, Card, CardHeader } from "../ui/primitives";

const timelineIcon: Record<TimelineEvent["kind"], { icon: IconName; tone: string }> = {
  created: { icon: "git", tone: "bg-slate-100 text-slate-600" },
  build: { icon: "check", tone: "bg-emerald-50 text-emerald-600" },
  scan: { icon: "shield", tone: "bg-azure-50 text-azure-600" },
  ai: { icon: "sparkles", tone: "bg-iq-50 text-iq-600" },
  approval: { icon: "users", tone: "bg-amber-50 text-amber-600" },
  deploy: { icon: "rocket", tone: "bg-azure-50 text-azure-600" },
  alert: { icon: "alert", tone: "bg-red-50 text-red-600" },
};

export function ReleaseDetailView({ release }: { release: Release }) {
  const insights = useMemo(() => demoInsights(release), [release]);
  const a = analyze(release);
  const [status, setStatus] = useState<ReleaseStatus>(release.status);
  const [toast, setToast] = useState<string | null>(null);
  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3200);
  };

  const groups = ["Quality", "Security", "Compliance", "Operational"] as const;
  const passed = release.policyChecks.filter((c) => c.status === "pass").length;
  const decided = status === "Approved" || status === "Blocked" || status === "Deployed" || status === "Rolled back";
  const s = release.signals;
  const impactProfile = useMemo(
    () => ({
      riskLevel: a.risk.level,
      apiChange: release.changes.some((c) => /\b(api|sdk|client|webhook|contract|endpoint)\b/i.test(c.title)),
      dataChange: release.signals.dbMigrations > 0,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [release.id],
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contoso Bank", href: "/demo" }, { label: "Releases", href: "/releases" }, { label: `${release.name} ${release.version}` }]}
        icon="rocket"
        title={
          <span className="flex items-center gap-2.5">
            {release.name}
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[14px] font-medium text-slate-600">{release.version}</span>
          </span>
        }
        subtitle={release.summary}
        meta={
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
            <StatusBadge status={status} />
            <RiskBadge level={a.risk.level} score={a.risk.score} />
            <span className="inline-flex items-center gap-1"><Icon name="server" className="h-3.5 w-3.5" /><span className="font-mono">{release.service}</span></span>
            <span>·</span>
            <span>{release.environment}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1"><Icon name="calendar" className="h-3.5 w-3.5" />{release.scheduledFor}</span>
          </div>
        }
        actions={
          <>
            <Link href={`/analysis?id=${release.id}`}><Button variant="ai" icon="sparkles">AI analysis</Button></Link>
            <Button variant="danger" icon="xCircle" disabled={decided} onClick={() => { setStatus("Blocked"); flash("Release rejected. The owner has been notified and the decision is logged to the audit trail."); }}>Reject</Button>
            <Button variant="primary" icon="check" disabled={decided} onClick={() => { setStatus("Approved"); flash(a.recommendation === "Approve" ? "Approved. Deployment is unlocked." : `Approved with ${a.conditions.length} conditions attached. The deploy stays locked until they're met.`); }}>
              {a.recommendation === "Approve with conditions" ? "Approve with conditions" : "Approve"}
            </Button>
          </>
        }
      />
      <CommandBar>
        <Command icon="refresh">Refresh</Command>
        <Command icon="sparkles">Re-run analysis</Command>
        <Command icon="download">Evidence pack (PDF)</Command>
        <Command icon="git">Compare with previous</Command>
        <Command icon="external">Open in Azure DevOps</Command>
      </CommandBar>

      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 px-6 py-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {/* AI summary strip */}
          <div className="ai-border rounded-2xl shadow-[0_18px_40px_-28px_rgba(0,120,212,0.55)]">
            <div className="ai-surface flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-start">
              <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", recTone[a.recommendation].bg, recTone[a.recommendation].text)}>
                <Icon name={recTone[a.recommendation].icon} className="h-5 w-5" />
              </span>
              <div className="flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold text-slate-900">{a.headline}</span>
                  <span className="text-[11px] text-slate-400">AI confidence {a.confidence}%</span>
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-slate-600">{a.narrative}</p>
              </div>
              <Link href={`/analysis?id=${release.id}`} className="shrink-0 text-[12px] font-medium text-azure-700 hover:underline">Full analysis →</Link>
            </div>
          </div>

          {/* Dependency graph: what breaks if this release fails */}
          <ImpactGraph service={release.service} tag={release.version} profile={impactProfile} />
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <DowntimeCard estimate={insights.downtime} />
            <MethodologyCard conformance={insights.methodology.conformance} source={insights.methodology.source} />
          </div>
          <LinkedWorkCard work={insights.work} />
          <PipelinesCard pipelines={insights.pipelines} />
          <TestsCard tests={insights.tests} />

          {/* Release memory: similar past releases and how they turned out */}
          <SimilarReleases release={release} riskScore={a.risk.score} recommendation={a.recommendation} />

          {/* Policy gates */}
          <Card>
            <CardHeader
              icon="shield"
              title="Policy gates"
              description="Policy-as-code checks for regulated releases (SOX, PCI-DSS, DORA)"
              action={<span className="text-[12px] font-medium tabular-nums text-slate-600">{passed} of {release.policyChecks.length} passed</span>}
            />
            <div className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-2 md:divide-x md:divide-y-0">
              {[groups.slice(0, 2), groups.slice(2)].map((col, ci) => (
                <div key={ci} className="divide-y divide-slate-100">
                  {col.map((g) => (
                    <div key={g} className="px-5 py-3">
                      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g}</div>
                      <ul className="space-y-2.5">
                        {release.policyChecks.filter((c) => c.category === g).map((c) => <PolicyRow key={c.id} c={c} />)}
                      </ul>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Card>

          {/* Changes */}
          <Card>
            <CardHeader icon="git" title="Changes in this release" description={`${s.pullRequests} pull requests · ${s.commits} commits · ${s.filesChanged} files · ${release.tickets.join(", ")}`} />
            <table className="w-full text-[13px]">
              <tbody className="divide-y divide-slate-100">
                {release.changes.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="w-16 py-2.5 pl-5 font-mono text-[12px] text-azure-700">{c.id}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-800">{c.title}</div>
                      <div className="text-[11px] text-slate-400"><span className="font-mono">{c.area}</span> · {c.author}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px]"><span className="text-emerald-600">+{c.additions}</span> <span className="text-red-500">−{c.deletions}</span></td>
                    <td className="py-2.5 pr-5 text-right"><RiskBadge level={c.risk} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Timeline */}
          <Card>
            <CardHeader icon="history" title="Activity" description="Immutable audit trail, exportable for auditors" />
            <ol className="px-5 py-4">
              {(status !== release.status ? [{ at: "Just now", kind: "approval" as const, title: status === "Approved" ? "Approved by Release Manager" : "Rejected by Release Manager", actor: "Release Manager", detail: status === "Approved" && a.conditions.length ? `${a.conditions.length} conditions attached` : undefined }, ...release.timeline] : release.timeline).map((e, i, arr) => (
                <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                  {i < arr.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-20px)] w-px bg-slate-200" />}
                  <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full", timelineIcon[e.kind].tone)}>
                    <Icon name={timelineIcon[e.kind].icon} className="h-3.5 w-3.5" />
                  </span>
                  <div className="pt-0.5">
                    <div className="text-[13px] font-medium text-slate-800">{e.title}</div>
                    <div className="text-[11px] text-slate-400">{e.at}{e.actor ? ` · ${e.actor}` : ""}{e.detail ? ` · ${e.detail}` : ""}</div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        {/* Right rail */}
        <div className="space-y-5">
          <Card>
            <CardHeader title="Risk score" description="Explainable: every point traces back to a signal" action={<RecommendationBadge rec={a.recommendation} />} />
            <div className="flex flex-col items-center px-5 pt-4">
              <RiskGauge score={a.risk.score} level={a.risk.level} />
              <span className={cn("mt-1 text-[12px] font-semibold", riskTone[a.risk.level].text)}>{a.risk.level} risk</span>
            </div>
            <ul className="space-y-2.5 px-5 py-4">
              {a.risk.factors.slice(0, 5).map((f) => (
                <li key={f.key}>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-slate-700">{f.label}</span>
                    <span className={cn("font-medium tabular-nums", f.impact > 0 ? "text-orange-600" : "text-emerald-600")}>{f.impact > 0 ? "+" : ""}{f.impact}</span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                    <div className={cn("h-full rounded-full", f.impact > 0 ? "bg-orange-400" : "bg-emerald-400")} style={{ width: `${Math.min(100, Math.abs(f.impact) * 6.5)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader icon="users" title="Approvals" description="Change Advisory Board · 3 of 3 required" />
            <ul className="divide-y divide-slate-100">
              {release.approvals.map((ap) => {
                const st = status === "Approved" && ap.status === "pending" && ap.approver.name === "SRE Lead" ? "approved" : ap.status;
                return (
                  <li key={ap.approver.name} className="flex items-center gap-3 px-5 py-3">
                    <Avatar initials={ap.approver.initials} className="h-8 w-8 text-[11px]" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-slate-800">{ap.approver.name}</div>
                      <div className="truncate text-[11px] text-slate-400">{ap.team}{ap.comment ? ` · “${ap.comment}”` : ap.at ? ` · ${ap.at}` : ""}</div>
                    </div>
                    <Badge className={st === "approved" ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : st === "rejected" ? "bg-red-50 text-red-700 ring-red-600/20" : "bg-slate-50 text-slate-600 ring-slate-500/20"}>
                      {st === "approved" ? "Approved" : st === "rejected" ? "Rejected" : "Pending"}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader title="Essentials" />
            <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 px-5 py-4 text-[12px]">
              {[
                ["Release ID", <span key="id" className="font-mono">{release.id}</span>],
                ["Team", release.team],
                ["Owner", release.owner.name],
                ["Created", release.createdAt],
                ["Lines changed", s.linesChanged.toLocaleString()],
                ["Test coverage", `${s.testCoverage}% (${s.coverageDelta >= 0 ? "+" : ""}${s.coverageDelta})`],
                ["Vulnerabilities", `${s.criticalVulns} critical · ${s.highVulns} high`],
                ["Migrations", String(s.dbMigrations)],
                ["Behind flags", `${s.featureFlagged}%`],
                ["Downstream", `${s.dependentServices} services`],
              ].map(([k, v]) => (
                <div key={String(k)} className="contents">
                  <dt className="text-slate-400">{k}</dt>
                  <dd className="text-slate-800">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      </div>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-sm items-start gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 text-[13px] shadow-xl">
          <span className="mt-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"><Icon name="check" className="h-3 w-3" strokeWidth={2.4} /></span>
          <span className="text-slate-700">{toast}</span>
        </div>
      )}
    </>
  );
}

function PolicyRow({ c }: { c: PolicyCheck }) {
  return (
    <li className="flex items-start gap-2.5">
      <CheckIcon status={c.status} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] text-slate-800">{c.name}</span>
          <span className={cn("text-[11px] font-medium", checkTone[c.status].text)}>{checkTone[c.status].label}</span>
        </div>
        <div className="text-[11px] text-slate-400">{c.detail}</div>
      </div>
    </li>
  );
}
