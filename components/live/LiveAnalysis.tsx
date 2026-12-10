import Link from "next/link";
import { cn, riskTone } from "@/lib/format";
import type { AnalysisSelection } from "@/lib/live/analysis";
import type { LiveItem } from "@/lib/live/views";
import { RiskGauge } from "../charts/RiskGauge";
import { ApprovalPill, GateBadge } from "../governance/parts";
import { ImpactGraph } from "../release/ImpactGraph";
import { DowntimeCard, MethodologyCard } from "../insights/InsightCards";
import { LinkedWorkCard } from "../insights/LinkedWorkCard";
import { PipelinesCard } from "../insights/PipelinesCard";
import { TestsCard } from "../insights/TestsCard";
import { PageHeader } from "../shell/PageHeader";
import { AssistantPanel } from "./AssistantPanel";
import { Icon } from "../ui/Icon";
import { Card, CardHeader } from "../ui/primitives";
import { DownloadMenu, SyncNowButton } from "./actions";
import { ago, DecisionBadge } from "./parts";

const DECISION_TONE: Record<string, string> = {
  Approve: "border-emerald-200 bg-emerald-50 text-emerald-800",
  "Approve with conditions": "border-amber-200 bg-amber-50 text-amber-800",
  Delay: "border-orange-200 bg-orange-50 text-orange-800",
  Block: "border-red-200 bg-red-50 text-red-800",
};
const DECISION_ICON: Record<string, "check" | "alert" | "clock" | "block"> = { Approve: "check", "Approve with conditions": "alert", Delay: "clock", Block: "block" };

/**
 * AI Analysis for a signed-in workspace: the queue of open PRs and recent releases sorted by risk,
 * and the full explanation for the selected one. Server-rendered from the stored assessments; the
 * live provider re-renders it whenever a change is scored, synced or approved.
 */
export function LiveAnalysis({ queue, sel, owner, repositoryIds, admin = false }: { queue: LiveItem[]; sel: AnalysisSelection | null; owner: string; repositoryIds: number[]; admin?: boolean }) {
  const selected = sel?.slug;
  return (
    <>
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "AI Analysis" }]}
        icon="sparkles"
        title="AI Analysis"
        subtitle="Release analysis, risk scoring, impact assessment and deployment recommendations, all grounded in your engineering signals"
        actions={
          <>
            <SyncNowButton repositoryIds={repositoryIds} label="Refresh from GitHub" />
            {sel && <DownloadMenu base={sel.d.kind === "pr" ? `/api/repositories/${sel.d.repositoryId}/pulls/${sel.d.prNumber}/deliver` : `/api/repositories/${sel.d.repositoryId}/releases/${sel.d.releaseId}/deliver`} />}
          </>
        }
      />
      <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {!queue.length || !sel ? (
          <Card className="p-8 text-center">
            <div className="text-[15px] font-medium text-slate-900">Nothing to analyse yet</div>
            <p className="mx-auto mt-1 max-w-lg text-[13px] text-slate-500">Open a pull request or publish a release on a connected repository and it&apos;s analysed here within seconds. You can also press Refresh from GitHub.</p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[300px_1fr]">
            <Card className="h-fit">
              <CardHeader title="Analysis queue" description={`Open PRs and recent releases · sorted by risk · ${queue.length}`} />
              <ul className="space-y-1 p-2">
                {queue.map((q) => {
                  const slug = q.href.replace("/releases/", "");
                  const on = slug === selected;
                  return (
                    <li key={q.key}>
                      <Link href={`/analysis?id=${slug}`} scroll={false} aria-current={on ? "page" : undefined} className={cn("block rounded-md px-3 py-2.5 transition-colors", on ? "bg-azure-50 ring-1 ring-inset ring-azure-200" : "hover:bg-slate-50")}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-slate-900">{q.service}</span>
                          <span className="text-[13px] font-semibold tabular-nums" style={{ color: riskTone[q.level].hex }}>{q.risk}</span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px]">
                          <span className="truncate font-mono text-slate-400">{q.label}{q.kind === "pr" && q.title ? ` · ${q.title}` : ""}</span>
                          <span className="shrink-0 text-slate-500">{q.decision}</span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
            <Detail sel={sel} admin={admin} />
          </div>
        )}
      </div>
    </>
  );
}

function Detail({ sel, admin }: { sel: AnalysisSelection; admin: boolean }) {
  const { d, governance, similar } = sel;
  const a = d.assessment;
  const n = a.narrative;
  const label = d.kind === "pr" ? `PR #${d.prNumber}` : a.tagName;
  const decision = a.recommendation.decision;
  const maxShare = Math.max(1, ...n.riskContributors.map((c) => c.sharePct));
  const profile = {
    riskLevel: a.risk.level,
    breaking: a.signals.breakingChanges > 0,
    apiChange: (a.signals.categories.api ?? 0) > 0,
    dataChange: (a.signals.categories.data ?? 0) + (a.signals.categories.migration ?? 0) > 0,
  };
  const approvals = governance.approvals.filter((r) => r.input_hash === a.inputHash && r.status !== "superseded");

  return (
    <div className="min-w-0 space-y-5">
      <Card className="ai-surface border-iq-200 p-5">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white"><Icon name="sparkles" className="h-3 w-3" /></span>
          <span className="font-semibold text-iq-700">Release Steward analysis</span>
          <span className="text-slate-300">·</span>
          <Link href={`/releases/${sel.slug}`} className="font-medium text-azure-700 hover:underline">{d.service} {label}</Link>
          <span className="text-slate-300">·</span>
          <span className="text-slate-500">{d.repository}</span>
          <span className="ml-auto flex items-center gap-1 text-slate-400"><Icon name="clock" className="h-3.5 w-3.5" /> Assessed {ago(d.assessedAt)} · {a.signals.commitCount} commits, {a.signals.pullCount} PRs · updates live</span>
        </div>
        <div className="mt-4 flex flex-col gap-5 lg:flex-row">
          <div className="min-w-0 flex-1">
            <span className={cn("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[13px] font-medium", DECISION_TONE[decision] ?? "border-slate-200 bg-slate-50 text-slate-700")}>
              <Icon name={DECISION_ICON[decision] ?? "alert"} className="h-3.5 w-3.5" /> {decision}
            </span>
            <h2 className="mt-3 text-[18px] font-semibold tracking-tight text-slate-900">{n.executiveSummary.headline}</h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-slate-700">{n.executiveSummary.body}</p>
            <p className="mt-2 text-[13.5px] font-medium text-slate-900">{n.executiveSummary.bottomLine}</p>
            {a.recommendation.conditions.length > 0 && (
              <>
                <div className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Conditions for approval</div>
                <ul className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                  {a.recommendation.conditions.map((c) => (
                    <li key={c} className="flex items-start gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-[12.5px] text-slate-700">
                      <Icon name="flag" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                      {c}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className="w-full shrink-0 rounded-2xl border border-slate-200/80 bg-white p-4 text-center shadow-sm lg:w-44">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Confidence</div>
            <div className="mt-1 text-[32px] font-semibold tabular-nums text-slate-900">{a.confidence.score}%</div>
            <div className="mx-auto mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-iq-500" style={{ width: `${a.confidence.score}%` }} /></div>
            <p className="mt-2 text-[11px] leading-snug text-slate-500">{a.confidence.summary}</p>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
        <Card>
          <CardHeader icon="target" title="Risk scoring" description="What moves the score, and by how much" action={<span className="rounded-md px-1.5 py-0.5 text-[12px] font-medium" style={{ color: riskTone[a.risk.level].hex, background: `${riskTone[a.risk.level].hex}14` }}>{a.risk.score} {a.risk.level}</span>} />
          <div className="flex justify-center pt-2"><RiskGauge score={a.risk.score} level={a.risk.level} size={170} /></div>
          <ul className="space-y-3 px-5 pb-5 pt-2">
            {n.riskContributors.slice(0, 7).map((c) => (
              <li key={c.ruleKey}>
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-slate-800">{c.factor}</div>
                    <div className="truncate text-[11px] text-slate-400" title={c.why}>{c.evidence.length ? c.evidence.slice(0, 3).map((e) => e.ref).join(", ") : c.why}</div>
                  </div>
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-orange-500" style={{ width: `${(c.sharePct / maxShare) * 100}%` }} /></div>
                  <span className="w-10 text-right text-[12.5px] font-medium tabular-nums text-orange-600">+{c.points}</span>
                </div>
              </li>
            ))}
            {!n.riskContributors.length && <li className="text-[13px] text-slate-500">No risk drivers found.</li>}
          </ul>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader icon="zap" title="What lowers the risk" description="Mitigations found in the change, and what's missing" />
            <ul className="space-y-2 px-5 pb-4">
              {n.mitigatingFactors.present.map((m) => (
                <li key={m.ruleKey} className="flex items-start gap-2 text-[12.5px] text-slate-700">
                  <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className="flex-1">{m.factor} <span className="text-slate-400">· {m.why}</span></span>
                  <span className="font-medium tabular-nums text-emerald-700">{m.points}</span>
                </li>
              ))}
              {n.mitigatingFactors.gaps.map((g) => (
                <li key={g} className="flex items-start gap-2 text-[12.5px] text-slate-600">
                  <Icon name="plus" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span>{g}</span>
                </li>
              ))}
              {!n.mitigatingFactors.present.length && !n.mitigatingFactors.gaps.length && <li className="text-[12.5px] text-slate-500">Nothing to add: standard process applies.</li>}
            </ul>
          </Card>
          <Card>
            <CardHeader icon="shield" title="Policy gate and approvals" action={<GateBadge status={governance.gate.status} />} description={governance.gate.summary} />
            <ul className="divide-y divide-slate-100">
              {governance.gate.results.filter((r) => ["blocked", "warning", "action"].includes(r.outcome)).map((r) => (
                <li key={r.key} className="px-5 py-2.5 text-[12.5px]"><span className="font-medium text-slate-800">{r.name}</span> <span className="text-slate-500">· {r.detail}</span></li>
              ))}
              {approvals.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-[12.5px]">
                  <span className="text-slate-800">{r.role}</span>
                  <span className="flex items-center gap-2 text-slate-400">{r.decided_by && <span>{r.decided_by}</span>}<ApprovalPill status={r.status} /></span>
                </li>
              ))}
            </ul>
            <div className="px-5 pb-4 pt-1"><Link href={`/releases/${sel.slug}`} className="text-[12.5px] font-medium text-azure-700 hover:underline">Approve or reject on the release page</Link></div>
          </Card>
        </div>
      </div>

      <ImpactGraph service={d.service} tag={label} profile={profile} />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <DowntimeCard estimate={sel.insights.downtime} />
        <MethodologyCard conformance={sel.insights.methodology.conformance} source={sel.insights.methodology.source} />
      </div>
      <LinkedWorkCard work={sel.insights.work} />
      <PipelinesCard pipelines={sel.insights.pipelines} />
      <TestsCard tests={sel.insights.tests} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader icon="rocket" title="Deployment recommendation" description={`${n.deploymentStrategy.approach} · ${n.deploymentStrategy.window}`} />
          <ol className="list-decimal space-y-1.5 p-5 pl-9 pt-1 text-[13px] text-slate-700">{n.deploymentStrategy.rolloutSteps.map((s) => <li key={s}>{s}</li>)}</ol>
          <div className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500"><strong className="font-medium text-slate-700">Rollback:</strong> {n.rollbackRecommendation.complexity} complexity · {n.rollbackRecommendation.estimatedTime}</div>
        </Card>
        <Card>
          <CardHeader icon="history" title="Similar past releases" description={similar ? similar.insight.statement : d.kind === "pr" ? "Shown once this change ships as a release" : "Not enough release history yet"} />
          <ul className="divide-y divide-slate-100">
            {similar?.similar.slice(0, 4).map((s) => (
              <li key={`${s.entry.service}-${s.entry.tag}`} className="flex items-center gap-3 px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] text-slate-800"><span className="font-mono">{s.entry.service} {s.entry.tag}</span></div>
                  <div className="truncate text-[11.5px] text-slate-400">{s.entry.outcome ? `Outcome: ${s.entry.outcome.status.replace("_", " ")}` : "No outcome recorded"} · {s.sharedTraits.slice(0, 2).join(", ")}</div>
                </div>
                <span className="text-[13px] font-semibold tabular-nums text-slate-900">{Math.round(s.similarity * 100)}%</span>
              </li>
            ))}
            {similar && !similar.similar.length && <li className="px-5 py-4 text-[13px] text-slate-500">No similar releases yet.</li>}
          </ul>
          {similar?.insight.lessons.length ? <ul className="space-y-1 border-t border-slate-100 px-5 py-3 text-[12px] text-slate-600">{similar.insight.lessons.slice(0, 3).map((l) => <li key={l}>· {l}</li>)}</ul> : null}
        </Card>
      </div>

      <AssistantPanel key={sel.slug} slug={sel.slug} admin={admin} />

      <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <Icon name="shield" className="h-3.5 w-3.5" />
        Deterministic engine v{a.engineVersion}: every point is explained and the same inputs always give the same result. <DecisionBadge decision={decision} />
      </p>
    </div>
  );
}
