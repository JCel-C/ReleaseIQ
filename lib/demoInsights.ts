import { analyze } from "./ai";
import { DEFAULT_COSTS, estimateDowntime, type DowntimeEstimate, type RollbackLevel } from "./downtime";
import type { SignalSnapshot } from "./engine/types";
import { analyzeImpact } from "./graph/impact";
import { demoGraph } from "./graph/demo";
import { evaluateConformance, METHODOLOGY_BY_ID, type Conformance } from "./methodology";
import type { Release } from "./types";
import { demoLinkedWork } from "./workitems/demo";
import type { LinkedWork } from "./workitems/tree";
import { demoPipelines } from "./pipelines/demo";
import type { ChangePipelines } from "./pipelines/types";

/**
 * Methodology conformance and cost of failure for the Contoso Bank demo data.
 * No database imports, so the demo screens can use it in the browser.
 */
export interface ChangeInsights {
  methodology: { source: string; conformance: Conformance | null };
  downtime: DowntimeEstimate | null;
  work: LinkedWork;
  pipelines: ChangePipelines;
}

// ------------------------------------------------------------------ demo (Contoso Bank)

/** Which methodology each demo team follows, to show a mix. */
export const DEMO_METHODOLOGY: Record<string, string> = {
  "payments-api": "scrum",
  "identity-svc": "devops",
  "checkout-web": "trunk",
  "pricing-engine": "kanban",
  "search-indexer": "tdd",
  "ledger-core": "waterfall",
  "mobile-bff": "safe",
  notifications: "bdd",
  "data-pipeline": "waterfall",
};
/** Downtime cost per hour (USD) the demo bank has set for its main services. */
export const DEMO_COSTS: Record<string, number> = { "payments-api": 45_000, "checkout-web": 30_000, "identity-svc": 25_000, "ledger-core": 20_000, "mobile-bff": 15_000, "payouts-worker": 12_000 };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Map the demo data's signals onto the engine's signal snapshot, for the methodology checks. */
export function demoSignals(r: Release): SignalSnapshot {
  const s = r.signals;
  const m = r.scheduledFor.match(/^(\w{3}).*?(\d{1,2}):\d{2}/);
  const weekday = m ? Math.max(0, DAYS.indexOf(m[1])) : 2;
  const hourUtc = m ? (Number(m[2]) - 2 + 24) % 24 : 10; // demo times are SAST (UTC+2)
  return {
    pullCount: s.pullRequests,
    commitCount: s.commits,
    authorCount: new Set(r.changes.map((c) => c.author)).size || 1,
    firstTimeAuthors: 0,
    daysSincePrevious: null,
    semverBump: "unknown",
    categories: { migration: s.dbMigrations, config: s.configChanges, infra: s.infraChanges ? 1 : 0 },
    breakingChanges: 0,
    reverts: 0,
    hotfixes: 0,
    unlinkedCommitRatio: s.authorFamiliarity < 50 ? 0.1 : 0,
    fastMergedPulls: 0,
    undocumentedPullRatio: s.failingTests > 0 ? 0.2 : 0,
    flaggedChanges: Math.round((s.pullRequests * s.featureFlagged) / 100),
    testChanges: s.coverageDelta >= 0 ? s.pullRequests : Math.round(s.pullRequests / 2),
    scopes: [],
    publishedWeekday: weekday,
    publishedHourUtc: hourUtc,
    windowCovered: true,
  };
}

export function demoInsights(r: Release): ChangeInsights {
  const a = analyze(r);
  const methodology = DEMO_METHODOLOGY[r.service] ?? null;
  const approvalsComplete = r.approvals.length ? r.approvals.every((x) => x.status === "approved") : null;
  const work = demoLinkedWork(r);
  const pipelines = demoPipelines(r);
  const conformance = methodology ? evaluateConformance(methodology, { kind: "release", signals: demoSignals(r), approvalsComplete, traceability: { linked: work.linkedPulls, total: work.totalPulls }, pipelines: { runs: pipelines.latest.length, passed: pipelines.succeeded, failed: pipelines.failed, running: pipelines.running } }) : null;
  const node = demoGraph.nodes.find((n) => n.id === r.service);
  const rollback: RollbackLevel = r.signals.dbMigrations > 0 || r.signals.infraChanges ? "High" : a.risk.level === "Low" ? "Low" : "Medium";
  const downtime = node
    ? estimateDowntime({
        impact: analyzeImpact(demoGraph, node.id, { riskLevel: a.risk.level, dataChange: r.signals.dbMigrations > 0 }),
        serviceNode: node,
        riskLevel: a.risk.level,
        rollback,
        currency: "USD",
        defaults: DEFAULT_COSTS,
        costs: DEMO_COSTS,
      })
    : null;
  return { methodology: { source: methodology ? `demo: the ${METHODOLOGY_BY_ID.get(methodology)!.short} team` : "not set", conformance }, downtime, work, pipelines };
}
