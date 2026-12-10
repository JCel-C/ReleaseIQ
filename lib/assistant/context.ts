import type { Assessment } from "../engine/types";
import type { GateResult } from "../governance/policies";
import type { SimilarityResult } from "../memory/types";
import type { ChangeInsights } from "../live/insights";
import type { LiveDetail } from "../live/views";
import type { WorkNode } from "../workitems/tree";

/**
 * What Claude is told about one release or pull request: everything Release Steward already knows about it,
 * as labelled evidence (F1 = risk factor, C1 = change, W1 = work item, P1 = pipeline run, S1 = similar
 * past release, G1 = policy, A1 = approval, K1 = cost of failure). Claude cites these labels, and
 * Release Steward drops any citation it didn't give, so every claim points back at real data.
 *
 * Pure and deterministic: the same inputs give the same text (and the same prompt-cache prefix).
 */

export interface EvidenceItem {
  id: string;
  kind: "factor" | "change" | "work" | "pipeline" | "similar" | "policy" | "approval" | "cost";
  label: string;
  url?: string;
}

export interface AssistantInput {
  d: Pick<LiveDetail, "kind" | "assessment" | "repository" | "service" | "url" | "at" | "status" | "author" | "prNumber">;
  gate: GateResult;
  approvals: { role: string; status: string; decidedBy: string | null }[];
  similar: SimilarityResult | null;
  insights: Pick<ChangeInsights, "methodology" | "downtime" | "work" | "pipelines">;
}

export interface AssistantContext {
  text: string;
  evidence: EvidenceItem[];
}

const MAX = { factors: 14, changes: 25, work: 20, pipelines: 12, similar: 4 };
const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function buildContext(input: AssistantInput): AssistantContext {
  const { d, gate, approvals, similar, insights } = input;
  const a: Assessment = d.assessment;
  const evidence: EvidenceItem[] = [];
  const add = (prefix: string, kind: EvidenceItem["kind"], label: string, url?: string) => {
    const id = `${prefix}${evidence.filter((e) => e.id.startsWith(prefix) && /^\d+$/.test(e.id.slice(prefix.length))).length + 1}`;
    evidence.push({ id, kind, label, ...(url ? { url } : {}) });
    return id;
  };
  const L: string[] = [];
  const title = d.kind === "pr" ? `Pull request #${d.prNumber} in ${d.repository}` : `Release ${a.tagName} of ${d.repository}`;

  L.push(`# ${title}`);
  L.push(`Service: ${d.service}. Status: ${d.status}. Author: ${d.author ?? "unknown"}. Date: ${d.at}.`);
  L.push("");
  L.push("## Release Steward assessment (deterministic; the source of truth for scores and decisions)");
  L.push(`Risk ${a.risk.score}/100 (${a.risk.level}). Confidence ${a.confidence.score}/100 (${a.confidence.level}). Business impact ${a.businessImpact.level}. Technical impact ${a.technicalImpact.level}. Blast radius ${a.blastRadius.level}${a.blastRadius.components.length ? ` (${a.blastRadius.components.slice(0, 8).join(", ")})` : ""}. Rollback ${a.rollback.level}: ${clip(a.rollback.strategy, 200)}.`);
  L.push(`Recommendation: ${a.recommendation.decision}. ${clip(a.recommendation.summary, 300)}`);
  if (a.recommendation.conditions.length) L.push(`Conditions: ${a.recommendation.conditions.map((c) => clip(c, 160)).join(" | ")}`);
  const s = a.signals;
  L.push(`Signals: ${s.pullCount} pull requests, ${s.commitCount} commits, ${s.authorCount} authors (${s.firstTimeAuthors} first-time), ${s.breakingChanges} breaking, ${s.reverts} reverts, ${s.hotfixes} hotfixes, ${s.testChanges} changes touching tests, ${s.flaggedChanges} behind feature flags, ${Math.round(s.unlinkedCommitRatio * 100)}% commits without a pull request, semver ${s.semverBump}${s.daysSincePrevious !== null ? `, ${s.daysSincePrevious} days since the previous release` : ""}.`);

  L.push("");
  L.push("## Risk factors (points added to or taken off the score)");
  const factors = [...a.explanations].filter((e) => e.points !== 0).sort((x, y) => Math.abs(y.points) - Math.abs(x.points) || x.key.localeCompare(y.key)).slice(0, MAX.factors);
  for (const f of factors) {
    const id = add("F", "factor", `${f.label} (${f.points > 0 ? "+" : ""}${f.points})`);
    const ev = f.evidence.slice(0, 4).map((e) => `${e.ref} ${clip(e.title, 70)}`).join("; ");
    L.push(`[${id}] ${f.dimension}: ${f.label}, ${f.points > 0 ? "+" : ""}${f.points}. ${clip(f.rationale, 220)}${ev ? ` Evidence: ${ev}` : ""}`);
  }
  if (!factors.length) L.push("(none)");

  L.push("");
  L.push("## Changes (pull requests)");
  const pulls = insights.work.pulls.slice(0, MAX.changes);
  for (const p of pulls) {
    const id = add("C", "change", `#${p.number} ${clip(p.title, 80)}`);
    L.push(`[${id}] #${p.number}: ${clip(p.title, 140)}${p.refs.length ? ` (work items ${p.refs.join(", ")})` : " (no work item)"}`);
  }
  if (insights.work.pulls.length > pulls.length) L.push(`(${insights.work.pulls.length - pulls.length} more not shown)`);
  if (!pulls.length) L.push("(none recorded)");

  L.push("");
  L.push(`## Linked work items (${insights.work.linkedPulls}/${insights.work.totalPulls} pull requests linked; trackers: ${insights.work.connectors.join(", ") || "none connected"})`);
  const flat: { n: WorkNode; depth: number }[] = [];
  const walk = (ns: WorkNode[], depth: number) => ns.forEach((n) => (flat.push({ n, depth }), walk(n.children, depth + 1)));
  walk(insights.work.tree, 0);
  for (const { n, depth } of flat.slice(0, MAX.work)) {
    const id = add("W", "work", `${n.key} ${clip(n.title, 70)}`, n.url || undefined);
    L.push(`${"  ".repeat(depth)}[${id}] ${n.type} ${n.key}: ${clip(n.title, 120)} (${n.status}${n.referenced ? ", referenced directly" : ""})`);
  }
  if (insights.work.unresolved.length) L.push(`Unresolved references: ${insights.work.unresolved.slice(0, 10).map((u) => `${u.ref.key} (${u.reason})`).join(", ")}`);
  if (!flat.length) L.push("(none)");

  L.push("");
  L.push(`## CI/CD (${insights.pipelines.succeeded} succeeded, ${insights.pipelines.failed} failed, ${insights.pipelines.running} running; deployed to: ${insights.pipelines.deployedTo.join(", ") || "nowhere yet"})`);
  for (const r of insights.pipelines.latest.slice(0, MAX.pipelines)) {
    const id = add("P", "pipeline", `${r.tool} ${clip(r.pipeline, 60)}: ${r.status}`, r.url || undefined);
    const failed = r.stages.filter((x) => x.status === "failed").map((x) => x.name);
    L.push(`[${id}] ${r.tool} · ${clip(r.pipeline, 80)} (${r.kind}${r.environment ? `, ${r.environment}` : ""}): ${r.status}${failed.length ? `, failed stages: ${failed.slice(0, 5).join(", ")}` : ""}`);
  }
  if (!insights.pipelines.latest.length) L.push(`(no runs found; sources: ${insights.pipelines.sources.join(", ") || "none"})`);

  L.push("");
  L.push(`## Policy gate: ${gate.status} (${gate.summary})`);
  for (const r of gate.results.filter((x) => x.outcome === "blocked" || x.outcome === "warning" || x.outcome === "action")) {
    const id = add("G", "policy", `${r.name}: ${r.outcome}`);
    L.push(`[${id}] ${r.name} (${r.mode}): ${r.outcome}. ${clip(r.detail, 200)}`);
  }
  if (!gate.results.some((x) => x.outcome === "blocked" || x.outcome === "warning" || x.outcome === "action")) L.push("All policies that apply pass.");

  L.push("");
  L.push("## Approvals for this assessment");
  for (const ap of approvals) {
    const id = add("A", "approval", `${ap.role}: ${ap.status}`);
    L.push(`[${id}] ${ap.role}: ${ap.status}${ap.decidedBy ? ` by ${ap.decidedBy}` : ""}`);
  }
  if (!approvals.length) L.push("(none required)");

  L.push("");
  L.push("## Similar past releases (release memory)");
  if (similar && similar.similar.length) {
    L.push(clip(similar.insight.statement, 300));
    for (const sr of similar.similar.slice(0, MAX.similar)) {
      const e = sr.entry;
      const id = add("S", "similar", `${e.service} ${e.tag} (${Math.round(sr.similarity * 100)}% similar)`);
      const inc = e.incidents.map((i) => `${i.externalRef} ${i.severity}: ${clip(i.title, 80)}`).join("; ");
      L.push(`[${id}] ${e.service} ${e.tag}, ${Math.round(sr.similarity * 100)}% similar, risk ${e.decision.riskScore}/100, outcome ${e.outcome?.status ?? "unknown"}${inc ? `, incidents: ${inc}` : ""}. Shared: ${sr.sharedTraits.slice(0, 4).join(", ")}.`);
    }
    if (similar.insight.lessons.length) L.push(`Lessons from their incidents: ${similar.insight.lessons.slice(0, 4).map((x) => clip(x, 160)).join(" | ")}`);
  } else L.push("(no comparable releases yet)");

  if (insights.downtime) {
    const k = insights.downtime;
    L.push("");
    const id = add("K", "cost", `Cost of failure: about ${Math.round(k.expected)} ${k.currency} expected`);
    L.push(`## Cost of failure\n[${id}] Chance of failure ${Math.round(k.chanceOfFailure * 100)}% (from ${k.chanceSource}); expected cost ${Math.round(k.expected)} ${k.currency}, ${Math.round(k.ifFails)} if it fails, worst case ${Math.round(k.worstCase)}.`);
  }
  if (insights.methodology.conformance) {
    const c = insights.methodology.conformance;
    L.push("");
    L.push(`## Methodology: ${c.methodology.name}: ${c.level}${c.score !== null ? ` (${c.score}/100)` : ""}. ${clip(c.summary, 240)}`);
  }
  return { text: L.join("\n"), evidence };
}

/** Keep only citations Release Steward actually gave Claude (the grounding check). */
export function keepKnown(ids: unknown, evidence: EvidenceItem[]): string[] {
  const known = new Set(evidence.map((e) => e.id));
  return Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && known.has(x)))] : [];
}
