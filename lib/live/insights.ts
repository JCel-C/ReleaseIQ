import type { DatabaseSync } from "node:sqlite";
import type { ChangeInsights } from "../demoInsights";
import { estimateDowntime, type DowntimeEstimate } from "../downtime";
import type { SubjectGovernance } from "../governance/store";
import { analyzeImpact } from "../graph";
import { loadGraph } from "../graph/server";
import type { SimilarityResult } from "../memory/types";
import { evaluateConformance } from "../methodology";
import { resolveMethodology } from "../methodology/custom";
import { getSettings, methodologyFor, serviceCosts } from "../workspace";
import type { LiveDetail } from "./views";
import { linkedWork } from "../workitems/links";
import { changePipelines, subjectShas } from "../pipelines/store";
import { changeTests } from "../testresults/store";

export type { ChangeInsights };

/** Methodology conformance and cost of failure for one change, for Release Details and AI Analysis. */
export function liveInsights(db: DatabaseSync, userId: number, d: LiveDetail, governance: SubjectGovernance, similar: SimilarityResult | null): ChangeInsights & { methodology: { setting: ReturnType<typeof methodologyFor> } } {
  const settings = getSettings(db, userId);
  const a = d.assessment;
  const setting = methodologyFor(db, userId, d.repositoryId, settings);
  const approvalsComplete = governance.current.length ? governance.current.every((s) => s.status === "approved") : null;
  const methodology = resolveMethodology(db, userId, setting.methodology);

  const graph = loadGraph(db, userId);
  const node = graph.nodes.find((n) => n.repositoryId === d.repositoryId);
  let downtime: DowntimeEstimate | null = null;
  if (node) {
    const impact = analyzeImpact(graph, node.id, {
      riskLevel: a.risk.level,
      breaking: a.signals.breakingChanges > 0,
      apiChange: (a.signals.categories.api ?? 0) > 0,
      dataChange: (a.signals.categories.data ?? 0) + (a.signals.categories.migration ?? 0) > 0,
    });
    downtime = estimateDowntime({
      impact,
      serviceNode: node,
      riskLevel: a.risk.level,
      rollback: a.rollback.level,
      currency: settings.currency,
      defaults: settings.costByCriticality,
      costs: serviceCosts(db, userId),
      history: similar ? { withOutcome: similar.insight.similarWithOutcome, badRate: similar.insight.similarBadRate } : null,
    });
  }
  const subject = { type: d.kind, repositoryId: d.repositoryId, ref: d.kind === "pr" ? d.prNumber! : d.releaseId!, assessment: a };
  const work = linkedWork(db, userId, subject);
  const pipelines = changePipelines(db, userId, subject);
  // Same commits, oldest first, as the engine used: a PR's head commit, or the release's commits.
  const tests = changeTests(db, d.repositoryId, d.kind === "pr" ? subjectShas(db, subject).reverse() : [...subjectShas(db, subject)]);
  const conformance = methodology
    ? evaluateConformance(methodology, {
        kind: d.kind,
        signals: a.signals,
        approvalsComplete,
        approvals: governance.current.map((x) => ({ role: x.role, status: x.status })),
        traceability: governance.traceability,
        pipelines: governance.pipelines,
        deployedTo: pipelines.deployedTo,
      })
    : null;
  return { methodology: { source: methodology ? `${setting.source}${methodology.custom ? ` · version ${methodology.version}` : ""}` : "not set", conformance, setting }, downtime, work, pipelines, tests };
}

