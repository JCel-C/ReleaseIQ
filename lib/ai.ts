import { serviceContext } from "./data";
import { demoGraph } from "./graph/demo";
import { analyzeImpact } from "./graph/impact";
import { assessRisk } from "./risk";
import type { AIAnalysis, Recommendation, Release, RiskAssessment } from "./types";

/**
 * AI analysis layer.
 *
 * MVP: deterministic templates over the risk engine output, so the demo is
 * instant, free and reproducible.
 * Production: the same inputs (signals, risk factors, policy results, diffs,
 * incident history) go to an LLM with a structured-output schema matching
 * `AIAnalysis`. See ARCHITECTURE.md → "AI analysis".
 */

const MITIGATIONS: Record<string, { title: string; detail: string; effort: "Low" | "Medium" | "High"; riskReduction: number }> = {
  window: { title: "Move to a low-traffic window", detail: "Reschedule to Tue 10:00 SAST, when traffic is at 31% of peak and the owning team is on shift.", effort: "Low", riskReduction: 10 },
  migrations: { title: "Ship migrations separately (expand / contract)", detail: "Release the additive schema change first, verify for 24h, then ship the code that depends on it.", effort: "Medium", riskReduction: 9 },
  failingTests: { title: "Fix the failing required test", detail: "A required test is red on the release branch. The policy gate stays failed until it passes.", effort: "Low", riskReduction: 4 },
  coverage: { title: "Cover the highest-risk paths", detail: "Add tests around the files with the most churn. Release Steward found 14 uncovered branches in them.", effort: "Medium", riskReduction: 5 },
  coverageDelta: { title: "Recover the coverage regression", detail: "New code landed without tests. Require coverage on the changed lines before merging.", effort: "Medium", riskReduction: 4 },
  blast: { title: "Progressive canary with auto-rollback", detail: "Roll out 5% → 25% → 100% with SLO-burn auto-rollback and 15-minute bake times.", effort: "Low", riskReduction: 7 },
  criticalVulns: { title: "Patch the critical CVE", detail: "Upgrade the affected dependency to the fixed version. This is a hard policy gate for production.", effort: "Low", riskReduction: 20 },
  highVulns: { title: "Triage the high-severity findings", detail: "Accept the risk with a written justification, or patch before release.", effort: "Low", riskReduction: 4 },
  infra: { title: "Decouple the infrastructure change", detail: "Apply the Terraform/Helm change on its own, ahead of the application release.", effort: "Medium", riskReduction: 6 },
  size: { title: "Split the release", detail: "Ship the low-risk PRs now and isolate the high-risk ones in a follow-up release.", effort: "Medium", riskReduction: 5 },
  familiarity: { title: "Add a code-owner reviewer", detail: "The authors rarely touch these files. Add a reviewer from the owning team.", effort: "Low", riskReduction: 3 },
  incidents: { title: "Get the SRE on-call to acknowledge", detail: "This service had incidents recently. Make sure the on-call engineer has signed off and is watching the rollout.", effort: "Low", riskReduction: 2 },
  config: { title: "Diff runtime config against production", detail: "Check every config change against the live values before you deploy.", effort: "Low", riskReduction: 2 },
};

export function recommend(release: Release, risk: RiskAssessment): Recommendation {
  const securityFail = release.policyChecks.some((c) => c.category === "Security" && c.status === "fail");
  if (securityFail || risk.score >= 75) return "Block";
  const anyFail = release.policyChecks.some((c) => c.status === "fail");
  if (anyFail || risk.score >= 40) return "Approve with conditions";
  return "Approve";
}

export function analyze(release: Release): AIAnalysis & { risk: RiskAssessment; projectedScore: number } {
  const risk = assessRisk(release.signals);
  const rec = recommend(release, risk);
  const ctx = serviceContext[release.service];
  const increases = risk.factors.filter((f) => f.direction === "increase");
  const top = increases.slice(0, 3).map((f) => f.label.toLowerCase());

  const mitigations = increases
    .map((f) => MITIGATIONS[f.key])
    .filter(Boolean)
    .slice(0, 5);
  const projectedScore = Math.max(4, risk.score - mitigations.slice(0, 3).reduce((s, m) => s + m.riskReduction, 0));

  const conditions = release.policyChecks
    .filter((c) => c.status !== "pass")
    .map((c) => `${c.name}: ${c.detail}`);

  const incidents = ctx?.incidents ?? [];
  // Blast radius from the dependency graph engine (demo catalog), so it matches Release Details.
  const graphImpact = analyzeImpact(demoGraph, release.service, { riskLevel: risk.level, dataChange: release.signals.dbMigrations > 0 });
  const blast = graphImpact.impacted.length
    ? graphImpact.impacted.map((i) => ({ service: i.label, dependency: (i.depth === 1 ? "direct" : "indirect") as "direct" | "indirect", usersAffected: i.audience ?? "Not declared" }))
    : ctx?.blast ?? [{ service: `${release.service} consumers`, dependency: "direct" as const, usersAffected: "Internal" }];

  const headline =
    rec === "Block"
      ? `Block. ${release.policyChecks.find((c) => c.status === "fail" && c.category === "Security") ? "A hard security gate failed." : "Risk is too high for this window."}`
      : rec === "Approve with conditions"
        ? `Approve once ${conditions.length} condition${conditions.length === 1 ? " is" : "s are"} met.`
        : "Safe to ship. No blocking signals.";

  const narrative = [
    `${release.name} ${release.version} scores ${risk.score}/100 (${risk.level} risk).`,
    top.length ? `The biggest drivers are ${top.slice(0, -1).join(", ")}${top.length > 1 ? " and " : ""}${top[top.length - 1]}.` : "",
    incidents[0] ? `The change pattern closely matches ${incidents[0].id} ("${incidents[0].title}", ${incidents[0].similarity}% similar), which ended in: ${incidents[0].outcome.toLowerCase()}.` : "No similar past incidents found for this service.",
    blast.length > 2 ? `A failure would spread to ${blast.length} downstream services, including ${blast[0].service}.` : "",
    mitigations.length ? `The top ${Math.min(3, mitigations.length)} mitigations bring the projected score down to ${projectedScore}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const confidence = Math.min(96, 72 + incidents.length * 6 + Math.round(release.signals.commits / 10));

  return {
    releaseId: release.id,
    recommendation: rec,
    confidence,
    headline,
    narrative,
    conditions,
    mitigations,
    blastRadius: blast,
    similarIncidents: incidents,
    suggestedQuestions: [
      {
        q: "What is the single riskiest change?",
        a: release.changes[0]
          ? `${release.changes[0].id} "${release.changes[0].title}" by ${release.changes[0].author}: +${release.changes[0].additions}/−${release.changes[0].deletions} in ${release.changes[0].area}. It has the most churn in code with past incidents, so it carries most of the change-size and coverage risk.`
          : "No changes recorded.",
      },
      {
        q: "Can we ship this today?",
        a:
          rec === "Approve"
            ? "Yes. Every gate passes and the risk is low. Use the standard canary."
            : rec === "Block"
              ? `Not as it stands. ${mitigations[0]?.title ?? "Resolve the failing gates"} first, then ask Release Steward to re-analyze.`
              : `Yes, once these are done: ${conditions.slice(0, 2).map((c) => c.split(":")[0]).join(" and ")}. With the top mitigations applied, the score drops from ${risk.score} to ${projectedScore}.`,
      },
      {
        q: "Who needs to approve?",
        a: release.approvals.length
          ? release.approvals.map((a) => `${a.approver.name} (${a.team}): ${a.status}`).join(" · ")
          : "No approvers required.",
      },
    ],
    risk,
    projectedScore,
  };
}
