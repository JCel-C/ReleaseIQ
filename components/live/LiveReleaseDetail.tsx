import Link from "next/link";
import { cn } from "@/lib/format";
import type { LiveDetail } from "@/lib/live/views";
import type { SimilarityResult } from "@/lib/memory/types";
import { RiskGauge } from "../charts/RiskGauge";
import { ImpactGraph } from "../release/ImpactGraph";
import { DowntimeCard, MethodologyCard } from "../insights/InsightCards";
import { LinkedWorkCard } from "../insights/LinkedWorkCard";
import { PipelinesCard } from "../insights/PipelinesCard";
import { TestsCard } from "../insights/TestsCard";
import type { ChangeInsights } from "@/lib/demoInsights";
import { RiskBadge } from "../release/badges";
import { PageHeader } from "../shell/PageHeader";
import { Icon } from "../ui/Icon";
import { Badge, Button, Card, CardHeader } from "../ui/primitives";
import { DownloadMenu, SyncNowButton } from "./actions";
import { AssistantPanel } from "./AssistantPanel";
import type { ReviewView } from "@/lib/deployments";
import { ago, DecisionBadge, LiveStatus } from "./parts";
import type { SubjectGovernance } from "@/lib/governance/store";
import { ApprovalActions } from "../governance/actions";
import { ApprovalPill, GateBadge, OutcomePill, WaitingFor } from "../governance/parts";

const CONTROL: Record<string, string> = {
  Satisfied: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  Exception: "bg-amber-50 text-amber-800 ring-amber-600/20",
  "Not evidenced": "bg-slate-50 text-slate-600 ring-slate-300",
  "Action required": "bg-red-50 text-red-700 ring-red-600/20",
};

export function LiveReleaseDetail({ d, similar, governance, me, myRoles, holders, insights, admin, deployments = [] }: { d: LiveDetail; similar: SimilarityResult | null; governance: SubjectGovernance; me: string; myRoles: string[]; holders: Record<string, string[]>; insights: ChangeInsights; admin: boolean; deployments?: ReviewView[] }) {
  const a = d.assessment;
  const n = a.narrative;
  const label = d.kind === "pr" ? `PR #${d.prNumber}` : a.tagName;
  const deliverBase = d.kind === "pr" ? `/api/repositories/${d.repositoryId}/pulls/${d.prNumber}/deliver` : `/api/repositories/${d.repositoryId}/releases/${d.releaseId}/deliver`;
  const dims = [
    { k: "Confidence", v: a.confidence.score, l: a.confidence.level, s: a.confidence.summary },
    { k: "Business impact", v: a.businessImpact.score, l: a.businessImpact.level, s: a.businessImpact.summary },
    { k: "Technical impact", v: a.technicalImpact.score, l: a.technicalImpact.level, s: a.technicalImpact.summary },
    { k: "Blast radius", v: a.blastRadius.score, l: a.blastRadius.level, s: a.blastRadius.summary },
    { k: "Rollback", v: a.rollback.score, l: a.rollback.level, s: a.rollback.summary },
  ];
  const profile = {
    riskLevel: a.risk.level,
    breaking: a.signals.breakingChanges > 0,
    apiChange: (a.signals.categories.api ?? 0) > 0,
    dataChange: (a.signals.categories.data ?? 0) + (a.signals.categories.migration ?? 0) > 0,
  };

  return (
    <>
      <PageHeader
        crumbs={[{ label: d.repository, href: "/dashboard" }, { label: "Releases", href: "/releases" }, { label }]}
        icon={d.kind === "pr" ? "git" : "rocket"}
        title={<span className="flex items-center gap-2">{d.service} <span className="rounded bg-slate-100 px-1.5 py-px font-mono text-[13px] text-slate-600">{label}</span></span>}
        subtitle={<>{a.narrative.executiveSummary.headline} · assessed {ago(d.assessedAt)}</>}
        meta={<span className="flex items-center gap-2"><LiveStatus status={d.status} /><DecisionBadge decision={a.recommendation.decision} /><GateBadge status={governance.gate.status} /></span>}
        actions={
          <>
            <a href={d.url} target="_blank" rel="noreferrer"><Button icon="external">GitHub</Button></a>
            <SyncNowButton repositoryIds={[d.repositoryId]} label="Re-sync" />
            <DownloadMenu base={deliverBase} />
          </>
        }
      />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <div className="flex flex-col gap-5 p-5 md:flex-row md:items-center">
              <div className="shrink-0"><RiskGauge score={a.risk.score} level={a.risk.level} /></div>
              <div className="flex-1">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-iq-700"><Icon name="sparkles" className="h-3.5 w-3.5" />Executive summary</div>
                <p className="mt-2 text-[14px] leading-relaxed text-slate-800">{n.executiveSummary.body}</p>
                <p className="mt-2 text-[14px] font-medium text-slate-900">{n.executiveSummary.bottomLine}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 border-t border-slate-100 md:grid-cols-5">
              {dims.map((x, i) => (
                <div key={x.k} title={x.s} className={cn("px-4 py-3", i > 0 && "md:border-l md:border-slate-100")}>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{x.k}</div>
                  <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-slate-900">{x.v}<span className="text-[12px] font-normal text-slate-400">/100</span></div>
                  <div className="text-[12px] text-slate-500">{x.l}</div>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Before deploying" icon="flag" description={a.recommendation.summary} />
            <ul className="space-y-2 p-5 pt-3 text-[13px]">
              {a.recommendation.conditions.length ? a.recommendation.conditions.map((c) => (
                <li key={c} className="flex gap-2"><span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border border-slate-300" /><span className="text-slate-700">{c}</span></li>
              )) : <li className="text-slate-500">No conditions. Standard process applies.</li>}
            </ul>
            <div className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500"><strong className="font-medium text-slate-700">Approvals:</strong> {n.deploymentStrategy.approvals.map((x) => x.role).join(", ")}</div>
          </Card>
        </div>

        <AssistantPanel slug={d.kind === "pr" ? `pr-${d.repositoryId}-${d.prNumber}` : `live-${d.releaseId}`} admin={admin} />

        {deployments.length > 0 && <DeploymentsCard reviews={deployments} />}

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Policy gate" icon="shield" description={governance.gate.summary} action={<span className="flex items-center gap-2"><GateBadge status={governance.gate.status} /><Link href="/policies" className="text-[12px] font-medium text-azure-700 hover:underline">Policies</Link></span>} />
            <ul className="divide-y divide-slate-100">
              {governance.gate.results.filter((r) => r.outcome !== "off").map((r) => (
                <li key={r.key} className="flex items-start gap-3 px-5 py-2.5">
                  <div className="w-28 shrink-0 pt-0.5"><OutcomePill outcome={r.outcome} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-slate-900">{r.name} <span className="ml-1 text-[11px] font-normal uppercase text-slate-400">{r.mode}</span></div>
                    <div className="text-[12px] text-slate-500">{r.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Approvals" icon="users" description={`${governance.current.filter((x) => x.status === "approved").length} of ${governance.current.length} given for this assessment`} action={<Link href="/approvals" className="text-[12px] font-medium text-azure-700 hover:underline">All approvals</Link>} />
            <ul className="divide-y divide-slate-100">
              {governance.approvals.filter((r) => r.input_hash === a.inputHash && r.status !== "superseded").map((r) => (
                <li key={r.id} className="space-y-2 px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-slate-900">{r.role}</span>
                    <ApprovalPill status={r.status} />
                  </div>
                  {r.status === "pending" ? (
                    d.kind === "pr" && d.status !== "Open PR" ? <p className="text-[12px] text-slate-500">PR is no longer open.</p> : myRoles.includes(r.role) ? <ApprovalActions id={r.id} role={r.role} selfApproval={!!d.author && d.author.toLowerCase() === me.toLowerCase()} /> : <WaitingFor role={r.role} holders={holders[r.role]} />
                  ) : (
                    <p className="text-[12px] text-slate-500">{r.decided_by} · {r.decided_at ? ago(r.decided_at) : ""}{r.comment ? ` · "${r.comment}"` : ""}</p>
                  )}
                </li>
              ))}
              {governance.approvals.filter((r) => r.input_hash === a.inputHash && r.status !== "superseded").length === 0 && <li className="px-5 py-4 text-[13px] text-slate-500">No approvals required, or this change is outside the approval window.</li>}
            </ul>
            {governance.approvals.some((r) => r.status === "superseded") && (
              <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-400">{governance.approvals.filter((r) => r.status === "superseded").length} earlier request(s) superseded after re-assessment. See the audit log.</p>
            )}
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Risk contributors" description="Every point is a deterministic rule with evidence" icon="target" />
            <ul className="divide-y divide-slate-100">
              {n.riskContributors.map((c) => (
                <li key={c.ruleKey} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-slate-900">{c.factor}</span>
                    <span className="font-mono text-[12px] tabular-nums text-red-600">+{c.points}</span>
                  </div>
                  <p className="mt-0.5 text-[12px] leading-snug text-slate-500">{c.why}</p>
                  {c.evidence.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{c.evidence.slice(0, 6).map((e) => <span key={e.ref} title={e.title} className="rounded bg-slate-100 px-1.5 py-px font-mono text-[11px] text-slate-600">{e.ref}</span>)}</div>}
                </li>
              ))}
              {n.mitigatingFactors.present.map((m) => (
                <li key={m.ruleKey} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[13px]">
                  <span className="text-slate-700"><Icon name="check" className="mr-1.5 inline h-3.5 w-3.5 text-emerald-600" />{m.factor}</span>
                  <span className="font-mono text-[12px] tabular-nums text-emerald-600">{m.points}</span>
                </li>
              ))}
              {!n.riskContributors.length && <li className="px-5 py-4 text-[13px] text-slate-500">No risk drivers found.</li>}
            </ul>
          </Card>
          <div className="space-y-5">
            <Card>
              <CardHeader title="Deployment strategy" icon="rocket" description={`${n.deploymentStrategy.approach} · ${n.deploymentStrategy.window}`} />
              <ol className="list-decimal space-y-1.5 p-5 pl-9 pt-3 text-[13px] text-slate-700">{n.deploymentStrategy.rolloutSteps.map((s) => <li key={s}>{s}</li>)}</ol>
            </Card>
            <Card>
              <CardHeader title="Rollback" icon="refresh" description={`${n.rollbackRecommendation.complexity} complexity · ${n.rollbackRecommendation.estimatedTime}`} />
              <ol className="list-decimal space-y-1.5 p-5 pl-9 pt-3 text-[13px] text-slate-700">{n.rollbackRecommendation.steps.map((s) => <li key={s}>{s}</li>)}</ol>
              {n.rollbackRecommendation.pointOfNoReturn && <p className="mx-5 mb-4 rounded-md bg-orange-50 px-3 py-2 text-[12px] text-orange-900">{n.rollbackRecommendation.pointOfNoReturn}</p>}
            </Card>
          </div>
        </div>

        <ImpactGraph service={d.service} tag={label} profile={profile} />
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <DowntimeCard estimate={insights.downtime} admin={admin} />
          <MethodologyCard conformance={insights.methodology.conformance} source={insights.methodology.source} admin={admin} />
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <PipelinesCard pipelines={insights.pipelines} admin={admin} />
          <LinkedWorkCard work={insights.work} admin={admin} />
        </div>
        <TestsCard tests={insights.tests} admin={admin} />

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader title="Control observations" icon="shield" description="For auditors and compliance" />
            <ul className="divide-y divide-slate-100">
              {n.auditNarrative.controls.map((c) => (
                <li key={c.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-3"><span className="text-[13px] font-medium text-slate-900">{c.control}</span><Badge className={CONTROL[c.status] ?? ""}>{c.status}</Badge></div>
                  <p className="mt-0.5 text-[12px] text-slate-500">{c.detail}</p>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Similar releases" icon="history" description="Release memory: how releases like this turned out" />
            {similar && similar.similar.length ? (
              <ul className="divide-y divide-slate-100">
                {similar.similar.map((s) => (
                  <li key={String(s.entry.releaseId)} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={typeof s.entry.releaseId === "number" ? `/releases/live-${s.entry.releaseId}` : "#"} className="text-[13px] font-medium text-azure-700 hover:underline">{s.entry.service} <span className="font-mono text-[11px] text-slate-500">{s.entry.tag}</span></Link>
                      <span className="text-[12px] tabular-nums text-slate-500">{Math.round(s.similarity * 100)}% similar</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[12px] text-slate-500">
                      <RiskBadge level={s.entry.decision.riskLevel as "Low"} score={s.entry.decision.riskScore} />
                      <span>{s.entry.outcome ? `Outcome: ${s.entry.outcome.status.replace("_", " ")}` : "No outcome recorded"}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-4 text-[13px] text-slate-500">{d.kind === "pr" ? "Similar releases are shown once this change ships as a release." : "Not enough release history yet to compare."}</p>
            )}
          </Card>
        </div>
        <p className="break-words text-center text-[11px] text-slate-400 [overflow-wrap:anywhere]">Engine v{a.engineVersion} · narrative v{n.version} · input <span className="font-mono">{a.inputHash.slice(0, 16)}</span> · {n.auditNarrative.reproducibility}</p>
      </div>
    </>
  );
}

const DEPLOY_STATUS: Record<ReviewView["status"], string> = {
  waiting: "bg-amber-50 text-amber-800 ring-amber-600/20",
  approved: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  rejected: "bg-red-50 text-red-700 ring-red-600/20",
  closed: "bg-slate-100 text-slate-600 ring-slate-300",
};

/** GitHub deployments of this change that asked Release Steward (deployment protection). */
function DeploymentsCard({ reviews }: { reviews: ReviewView[] }) {
  const waiting = reviews.filter((r) => r.status === "waiting");
  return (
    <Card>
      <CardHeader
        icon="rocket"
        title="Deployments"
        description={waiting.length ? `${waiting.map((r) => r.environment).join(", ")} ${waiting.length === 1 ? "is" : "are"} waiting for this change's gate to pass` : "GitHub environments that asked Release Steward before deploying this change"}
        action={<Link href="/organisation#deployments" className="text-[12px] font-medium text-azure-700 hover:underline">Deployment protection</Link>}
      />
      <ul className="divide-y divide-slate-100">
        {reviews.map((r) => (
          <li key={r.id} className="px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset ${DEPLOY_STATUS[r.status]}`}>{r.status}</span>
              <span className="font-medium text-slate-900">{r.environment}</span>
              <a href={r.runUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-medium text-azure-700 hover:underline">Workflow run</a>
              <span className="ml-auto text-[11.5px] text-slate-400">{ago(r.decidedAt ?? r.requestedAt)}</span>
            </div>
            {r.reason && <p className="mt-1 text-[12px] text-slate-500">{r.reason}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
