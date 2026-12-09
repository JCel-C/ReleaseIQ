import { testTotals, type Signals } from "./signals";
import { CATEGORIES, categoryById } from "./taxonomy";
import type {
  BlastLevel,
  ConfidenceLevel,
  Dimension,
  DimensionResult,
  Evidence,
  Explanation,
  ImpactLevel,
  Recommendation,
  ReleaseContext,
  RiskLevel,
  RollbackLevel,
} from "./types";

/**
 * Deterministic scoring rules (engine v1). Each rule appends an Explanation, and a dimension's
 * score is the clamped sum of its explanations' points. Change weights here or in taxonomy.ts
 * and bump ENGINE_VERSION.
 */

const MAX_EVIDENCE = 8;
const r1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const plural = (n: number, w: string, p = `${w}s`) => `${n} ${n === 1 ? w : p}`;

class Ledger {
  items: Explanation[] = [];
  add(dimension: Dimension, key: string, label: string, points: number, maxPoints: number | null, rationale: string, evidence: Evidence[] = []) {
    this.items.push({ dimension, key, label, points: r1(points), maxPoints, rationale, evidence: evidence.slice(0, MAX_EVIDENCE) });
  }
  total(d: Dimension) {
    return this.items.filter((e) => e.dimension === d).reduce((s, e) => s + e.points, 0);
  }
}

export const riskLevel = (s: number): RiskLevel => (s >= 75 ? "Critical" : s >= 55 ? "High" : s >= 30 ? "Medium" : "Low");
const confidenceLevel = (s: number): ConfidenceLevel => (s >= 75 ? "High" : s >= 50 ? "Medium" : "Low");
const impactLevel = (s: number): ImpactLevel => (s >= 75 ? "Critical" : s >= 50 ? "High" : s >= 25 ? "Moderate" : "Low");
const blastLevel = (s: number): BlastLevel => (s >= 75 ? "Extensive" : s >= 50 ? "Wide" : s >= 25 ? "Moderate" : "Contained");
const rollbackLevel = (s: number): RollbackLevel => (s >= 75 ? "Very high" : s >= 50 ? "High" : s >= 25 ? "Medium" : "Low");

const hit = (s: Signals, id: string) => (s.categoryHits[id]?.length ?? 0) > 0;
const isWeekend = (d: number) => d === 5 || d === 6 || d === 0; // Fri, Sat, Sun (UTC)
const outOfHours = (h: number) => h < 6 || h >= 18;

export interface Scores {
  risk: DimensionResult<RiskLevel>;
  confidence: DimensionResult<ConfidenceLevel>;
  businessImpact: DimensionResult<ImpactLevel>;
  technicalImpact: DimensionResult<ImpactLevel>;
  blastRadius: DimensionResult<BlastLevel> & { components: string[] };
  rollback: DimensionResult<RollbackLevel> & { strategy: string };
  recommendation: { decision: Recommendation; conditions: string[]; summary: string };
  explanations: Explanation[];
}

export function score(ctx: ReleaseContext, s: Signals): Scores {
  const L = new Ledger();
  const pulls = ctx.pulls.length;
  const commits = ctx.commits.length;
  const units = s.units.length;
  const smallBatch = units > 0 && units <= 3 && commits <= 10;
  const allDocs = units > 0 && s.docsOnlyUnits === units;

  // ------------------------------------------------------------------ RISK
  L.add("risk", "risk.base", "Baseline", 5, null, "Every production release carries some baseline risk.");
  if (commits) L.add("risk", "risk.volume.commits", "Commit volume", Math.min(10, (10 * Math.log2(1 + commits)) / Math.log2(201)), 10, `${plural(commits, "commit")} since ${ctx.previous?.tagName ?? "the start of history"}. Risk grows logarithmically with change volume.`);
  if (pulls) L.add("risk", "risk.volume.pulls", "Pull request volume", Math.min(8, (8 * Math.log2(1 + pulls)) / Math.log2(41)), 8, ctx.kind === "pull_request" ? "The pull request under review." : `${plural(pulls, "merged pull request")} in this release.`);

  let categoryPts = 0;
  for (const cat of CATEGORIES) {
    const ev = s.categoryHits[cat.id];
    if (!ev) continue;
    const pts = Math.min(cat.risk.cap, cat.risk.first + cat.risk.each * (ev.length - 1));
    categoryPts += pts;
    L.add("risk", `risk.change.${cat.id}`, cat.label, pts, cat.risk.cap, `${plural(ev.length, "change")} matched. ${cat.rationale}`, ev);
  }
  if (categoryPts > 40) L.add("risk", "risk.change.cap", "Change-type cap", 40 - categoryPts, null, "Change-type contributions are capped at 40 points so one dimension can't dominate.");

  if (s.breaking.length) L.add("risk", "risk.breaking", "Breaking changes", Math.min(14, 10 + 2 * (s.breaking.length - 1)), 14, "Marked as breaking (`!:` or BREAKING CHANGE). Consumers must change too.", s.breaking);
  if (s.destructive.length) L.add("risk", "risk.destructive", "Destructive / one-way operations", Math.min(8, 6 + (s.destructive.length - 1)), 8, "Drops, renames, deletes or backfills can't be undone by redeploying.", s.destructive);

  if (commits && s.unlinkedCommits.length >= 2) {
    const ratio = s.unlinkedCommits.length / commits;
    L.add("risk", "risk.process.unlinked", "Commits without a reviewed PR", 8 * ratio, 8, `${Math.round(ratio * 100)}% of commits aren't linked to a merged PR, so there's no review or approval trail (segregation of duties).`, s.unlinkedCommits);
  }
  if (s.fastMerged.length) L.add("risk", "risk.process.fast_merge", "Merged within an hour of opening", Math.min(6, 2 * s.fastMerged.length), 6, "PRs merged under an hour after opening likely had little review.", s.fastMerged);
  if (pulls >= 3 && s.undocumented.length) L.add("risk", "risk.process.undocumented", "PRs without a description", 4 * (s.undocumented.length / pulls), 4, `${s.undocumented.length} of ${pulls} PRs have no meaningful description, which makes review and audit weaker.`, s.undocumented);
  if (s.reverts.length) L.add("risk", "risk.stability.reverts", "Reverts in this release", Math.min(6, 3 * s.reverts.length), 6, "Reverts mean code that was already merged was unstable.", s.reverts);
  if (s.hotfixes.length) L.add("risk", "risk.stability.hotfix", "Hotfix / urgent changes", Math.min(6, 4 + (s.hotfixes.length - 1)), 6, "Urgent fixes usually skip parts of the normal process.", s.hotfixes);

  if (s.firstTimeAuthors.length) L.add("risk", "risk.people.first_time", "First-time contributors", Math.min(4, s.firstTimeAuthors.length), 4, `${s.firstTimeAuthors.join(", ")} hadn't committed to the default branch before this release window.`);
  if (s.authors.length > 8) L.add("risk", "risk.people.many", "Many contributors", 3, 3, `${s.authors.length} authors. Larger batches across teams are harder to coordinate.`);
  if (s.authors.length === 1 && units >= 15) L.add("risk", "risk.people.concentrated", "Single-author release", 3, 3, `All ${units} changes come from ${s.authors[0]}, a key-person dependency for review and rollback.`);

  const isPR = ctx.kind === "pull_request";
  if (!isPR && isWeekend(s.weekday)) L.add("risk", "risk.timing.weekend", "Late-week / weekend release", 4, 4, "Published Friday–Sunday (UTC), when on-call coverage is thinnest.");
  if (!isPR && outOfHours(s.hourUtc)) L.add("risk", "risk.timing.hours", "Outside business hours", 2, 2, `Published at ${String(s.hourUtc).padStart(2, "0")}:00 UTC, outside 06:00–18:00.`);
  if (!isPR && s.daysSincePrevious !== null) {
    if (s.daysSincePrevious > 60) L.add("risk", "risk.cadence.big_batch", "Long gap since previous release", 6, 6, `${s.daysSincePrevious} days since ${ctx.previous!.tagName}. Large batches hide interacting changes.`);
    else if (s.daysSincePrevious > 30) L.add("risk", "risk.cadence.big_batch", "Long gap since previous release", 4, 6, `${s.daysSincePrevious} days since ${ctx.previous!.tagName}. Large batches hide interacting changes.`);
    else if (s.daysSincePrevious < 1 && s.semver.bump !== "prerelease") L.add("risk", "risk.cadence.rapid", "Rapid follow-up release", 3, 3, `Less than a day after ${ctx.previous!.tagName}, which suggests fixing forward.`);
  }
  const semverPts = { major: 8, minor: 2, patch: 0, prerelease: -4, unknown: 0 }[s.semver.bump];
  if (semverPts) L.add("risk", `risk.semver.${s.semver.bump}`, `Semantic version: ${s.semver.bump}`, semverPts, 8, s.semver.bump === "prerelease" ? "Pre-releases have limited production exposure." : `${s.semver.from} → ${s.semver.to} is a ${s.semver.bump} version bump.`);
  if ((ctx.release.body ?? "").trim().length < 40) L.add("risk", "risk.notes.missing", isPR ? "No PR description" : "No release notes", 2, 2, isPR ? "The PR description is missing or very short, which weakens review and the change record." : "Release notes are missing or very short, which weakens the change record.", [{ kind: "release", ref: ctx.release.tagName, title: ctx.release.name ?? ctx.release.tagName }]);

  if (s.flagged.length) L.add("risk", "risk.mitigation.flags", "Feature flags / canary", -Math.min(6, 1.5 * s.flagged.length), 6, "Changes behind flags or a canary can be switched off without a redeploy.", s.flagged);
  // Test results uploaded from CI (lib/testresults): the strongest evidence of whether the change works.
  const tt = testTotals(ctx.tests);
  const failingEvidence: Evidence[] = (ctx.tests?.suites ?? []).flatMap((x) => x.failing.map((f) => ({ kind: "test" as const, ref: x.suite, title: f.classname ? `${f.classname} › ${f.name}` : f.name })));
  if (tt && tt.failed > 0) L.add("risk", "risk.tests.failing", "Failing tests in CI", Math.min(20, 12 + 2 * (tt.failed - 1)), 20, `${plural(tt.failed, "test")} failed in the latest uploaded results (${plural(tt.suites, "suite")}). The change isn't known to work.`, failingEvidence);
  if (tt && tt.lineCoverage !== null && tt.lineCoverage < 40) L.add("risk", "risk.tests.coverage", "Low test coverage", 6, 6, `Line coverage is ${tt.lineCoverage}%, below 40%. Most of the code isn't exercised by tests.`);
  else if (tt && tt.lineCoverage !== null && tt.lineCoverage < 60) L.add("risk", "risk.tests.coverage", "Low test coverage", 3, 6, `Line coverage is ${tt.lineCoverage}%, below 60%.`);
  if (tt && tt.failed === 0 && tt.tests > 0) {
    const strong = tt.lineCoverage !== null && tt.lineCoverage >= 80;
    L.add("risk", "risk.mitigation.test_results", "Tests passed in CI", strong ? -6 : -4, 6, `All ${plural(tt.tests, "test")} passed${tt.skipped ? ` (${tt.skipped} skipped)` : ""} across ${plural(tt.suites, "suite")}${strong ? `, with ${tt.lineCoverage}% line coverage` : ""}.`);
  }
  if (s.tests.length) L.add("risk", "risk.mitigation.tests", "Test changes included", -Math.min(5, s.tests.length), 5, "Tests were added or updated alongside the changes.", s.tests);
  if (smallBatch) L.add("risk", "risk.mitigation.small", "Small batch", -4, 4, "Few changes, so it's easy to review, verify and roll back.");
  if (allDocs) L.add("risk", "risk.mitigation.docs", "Documentation-only", -6, 6, "Every change is docs or style only.");

  const risk = clamp(Math.round(L.total("risk")), 1, 100);

  // ------------------------------------------------------------ CONFIDENCE
  L.add("confidence", "confidence.base", "Starting confidence", 100, 100, "Confidence starts at 100 and drops for each gap in the evidence.");
  if (units === 0) L.add("confidence", "confidence.empty", "No changes attributed", -45, null, "No merged PRs or commits fall in this release window, so the score is mostly baseline.");
  else if (units < 3) L.add("confidence", "confidence.sample", "Small sample", -15, null, `Only ${plural(units, "change")} to analyse.`);
  if (!ctx.previous) L.add("confidence", "confidence.first_release", "First release in history", -15, null, "No previous release to bound the window, so everything imported before this tag is attributed to it.");
  else if (!s.windowCovered) L.add("confidence", "confidence.coverage", "Window not fully imported", -25, null, `Imported commits start at ${ctx.oldestImportedCommitAt ?? "n/a"}, after the window start (${ctx.window.start}). Raise IMPORT_MAX_COMMITS and re-import.`);
  if (commits > 0 && pulls === 0) L.add("confidence", "confidence.no_pulls", "No PR metadata", -10, null, "Commits exist but no merged PRs, so review, labels and descriptions can't be assessed.");
  if (pulls && s.undocumented.length) L.add("confidence", "confidence.descriptions", "Missing PR descriptions", -10 * (s.undocumented.length / pulls), null, "Classification relies on text, and empty descriptions hide intent.");
  if (pulls >= 3 && ctx.pulls.every((p) => p.labels.length === 0)) L.add("confidence", "confidence.labels", "No PR labels", -5, null, "No labels to corroborate the change classification.");
  const lowInfo = s.units.filter((u) => u.title.length < 12 || /^(wip|fix|fixes|update|updates|changes?|misc|tmp)\b/i.test(u.title)).length;
  if (tt && tt.tests > 0 && tt.skipped / tt.tests > 0.2) L.add("confidence", "confidence.skipped_tests", "Many skipped tests", -5, null, `${tt.skipped} of ${tt.tests} tests were skipped, so the results cover less than they seem to.`);
  if (units && lowInfo) L.add("confidence", "confidence.low_info", "Low-information messages", -10 * (lowInfo / units), null, `${lowInfo} of ${units} change titles carry little information (e.g. "fix", "wip").`);
  L.add("confidence", "confidence.no_diffs", "No file-level diff statistics", -10, null, "The imported data has no per-file diffs, so classification uses titles, messages, descriptions and labels.");

  const confidence = clamp(Math.round(L.total("confidence")), 5, 100);

  // -------------------------------------------------------- BUSINESS IMPACT
  const hitCats = CATEGORIES.filter((c) => hit(s, c.id));
  for (const c of hitCats) if (c.business) L.add("business_impact", `business.${c.id}`, c.label, c.business, 40, c.rationale, s.categoryHits[c.id]);
  if (s.semver.bump === "major") L.add("business_impact", "business.major", "Major version", 15, 15, "Major versions usually change behaviour that customers or partners rely on.");
  if (s.breaking.length) L.add("business_impact", "business.breaking", "Breaking change", 15, 15, "Breaking changes can interrupt integrations.", s.breaking);
  const business = clamp(Math.round(L.total("business_impact")), 0, 100);
  const bizTop = hitCats.filter((c) => c.business >= 15).sort((a, b) => b.business - a.business).slice(0, 2);
  const businessSummary = bizTop.length
    ? `Affects ${bizTop.map((c) => c.label.toLowerCase()).join(" and ")}. ${bizTop[0].rationale}`
    : hitCats.length
      ? "No business-critical areas detected. Changes are mostly internal or low-exposure."
      : "No business-relevant areas detected in the change text.";

  // ------------------------------------------------------- TECHNICAL IMPACT
  if (units) L.add("technical_impact", "technical.volume", "Change volume", Math.min(35, units * 2.5), 35, `${plural(units, "change unit")} (merged PRs plus commits outside PRs).`);
  let techCat = 0;
  for (const c of hitCats) {
    if (!c.technical) continue;
    const pts = Math.min(c.technical, 50 - techCat);
    if (pts <= 0) break;
    techCat += pts;
    L.add("technical_impact", `technical.${c.id}`, c.label, pts, c.technical, c.rationale, s.categoryHits[c.id]);
  }
  if (s.breaking.length) L.add("technical_impact", "technical.breaking", "Breaking change", 10, 10, "Requires coordinated changes in dependent code.", s.breaking);
  if (s.scopes.length) L.add("technical_impact", "technical.scopes", "Modules touched", Math.min(15, s.scopes.length * 3), 15, `Conventional-commit scopes: ${s.scopes.join(", ")}.`);
  const technical = clamp(Math.round(L.total("technical_impact")), 0, 100);
  const techTop = hitCats.filter((c) => c.technical >= 12).sort((a, b) => b.technical - a.technical).slice(0, 3);
  const technicalSummary = units
    ? `${plural(units, "change")}${techTop.length ? ` with ${techTop.map((c) => c.label.toLowerCase()).join(", ")}` : ""}${s.breaking.length ? ", including breaking changes" : ""}.`
    : "No code changes attributed to this release.";

  // ----------------------------------------------------------- BLAST RADIUS
  // Components = conventional-commit scopes (real module names). Without scopes, fall back to the broad areas touched.
  const components = s.scopes.length ? [...s.scopes] : hitCats.filter((c) => c.blast >= 10).map((c) => c.label);
  if (components.length) L.add("blast_radius", "blast.components", "Components affected", Math.min(40, components.length * 6), 40, `${plural(components.length, "component")}: ${components.join(", ")}${s.scopes.length ? " (from commit scopes)" : " (inferred from change areas)"}.`);
  let blastCat = 0;
  for (const c of hitCats) {
    if (c.blast < 10) continue;
    const pts = Math.min(c.blast, 45 - blastCat);
    if (pts <= 0) break;
    blastCat += pts;
    L.add("blast_radius", `blast.${c.id}`, c.label, pts, c.blast, c.rationale, s.categoryHits[c.id]);
  }
  if (s.breaking.length) L.add("blast_radius", "blast.breaking", "Breaking change", 15, 15, "Breaks reach every consumer of the changed interface.", s.breaking);
  const blast = clamp(Math.round(L.total("blast_radius")), 0, 100);
  const blastSummary = components.length
    ? `${plural(components.length, "component")} affected (${components.slice(0, 4).join(", ")}${components.length > 4 ? ", …" : ""}).${hit(s, "api") ? " API contract changes reach consumers outside this repository." : ""}${hit(s, "auth") ? " Auth changes affect every signed-in user." : ""}`
    : "Changes stay within a narrow area. No shared, API or platform components detected.";

  // --------------------------------------------------- ROLLBACK COMPLEXITY
  let rbCat = 0;
  for (const c of hitCats) {
    if (!c.rollback) continue;
    const pts = Math.min(c.rollback, 60 - rbCat);
    if (pts <= 0) break;
    rbCat += pts;
    L.add("rollback", `rollback.${c.id}`, c.label, pts, c.rollback, c.rationale, s.categoryHits[c.id]);
  }
  if (s.destructive.length) L.add("rollback", "rollback.destructive", "Destructive operations", 20, 20, "One-way data operations need a forward-fix or restore, not a redeploy.", s.destructive);
  if (s.breaking.length) L.add("rollback", "rollback.breaking", "Breaking change", 15, 15, "Consumers may already depend on the new contract.", s.breaking);
  if (s.semver.bump === "major") L.add("rollback", "rollback.major", "Major version", 10, 10, "Major upgrades often bundle migrations and contract changes.");
  if (s.flagged.length && units) L.add("rollback", "rollback.flags", "Feature flags available", -15 * Math.min(1, s.flagged.length / units), 15, `${s.flagged.length} of ${units} changes can be switched off with flags, a faster and safer rollback than a redeploy.`, s.flagged);
  if (smallBatch) L.add("rollback", "rollback.small", "Small batch", -10, 10, "Few changes to unwind.");
  const rollback = clamp(Math.round(L.total("rollback")), 0, 100);
  const prevRef = ctx.previous?.tagName ?? "the previous build";
  const strategy = [
    s.flagged.length ? "Disable the feature flags first." : null,
    hit(s, "migration") || hit(s, "data") ? `Redeploy ${prevRef} for the application. Schema/data changes need the tested down-migration or a forward-fix.` : `Redeploy ${prevRef} (stateless rollback).`,
    hit(s, "infra") ? "Revert infrastructure separately by applying the previous Terraform/Helm state." : null,
    hit(s, "config") ? "Restore the previous runtime configuration." : null,
  ]
    .filter(Boolean)
    .join(" ");
  const rollbackSummary = `${rollbackLevel(rollback)} complexity. ${strategy}`;

  // ------------------------------------------------------- RECOMMENDATION
  const timingRisk = !isPR && (isWeekend(s.weekday) || outOfHours(s.hourUtc));
  const conditions: string[] = [];
  for (const c of hitCats) if (c.condition) conditions.push(c.condition);
  if (blast >= 50) conditions.push("Roll out progressively (canary 5% → 25% → 100%) with automatic rollback on SLO burn.");
  if (commits && s.unlinkedCommits.length / commits > 0.3) conditions.push("Link direct commits to reviewed PRs or a change ticket (segregation of duties).");
  if (s.breaking.length) conditions.push("Notify downstream consumers and publish a migration guide.");
  if ((ctx.release.body ?? "").trim().length < 40) conditions.push(isPR ? "Add a PR description: what changes, why, and how it was tested." : "Publish release notes for the change record.");
  if (confidence < 50) conditions.push("Low confidence: improve the data (PR descriptions, full commit history) before relying on this score.");
  if (tt && tt.failed > 0) conditions.unshift(`Fix the ${plural(tt.failed, "failing test")} and upload passing results.`);
  if (ctx.release.draft) conditions.push(isPR ? "Draft PR: mark it ready for review before merging." : "Draft release: publish it before deployment.");

  let decision: Recommendation;
  const rule = (key: string, label: string, rationale: string) => L.add("recommendation", key, label, 0, null, rationale);
  if (risk >= 80) {
    decision = "Block";
    rule("rec.block.risk", "Risk ≥ 80", `Risk ${risk}/100 is above the block threshold (80).`);
  } else if (s.destructive.length && s.breaking.length) {
    decision = "Block";
    rule("rec.block.destructive_breaking", "Destructive + breaking", "Combines one-way data operations with breaking changes. Split the release or add an expand/contract plan.");
  } else if (rollback >= 75 && business >= 75) {
    decision = "Block";
    rule("rec.block.irreversible_critical", "Hard to roll back, business-critical", `Rollback complexity ${rollback} and business impact ${business} are both ≥ 75.`);
  } else if (tt && tt.failed > 0) {
    decision = "Delay";
    rule("rec.delay.tests", "Failing tests", `${plural(tt.failed, "test")} failed in CI. Ship once they pass.`);
  } else if (risk >= 55 && timingRisk) {
    decision = "Delay";
    rule("rec.delay.timing", "High risk outside a safe window", `Risk ${risk}/100 published ${isWeekend(s.weekday) ? "late in the week" : "outside business hours"}. Reschedule to a weekday business-hours window.`);
    conditions.unshift("Reschedule to a Tuesday–Thursday business-hours window with the owning team on shift.");
  } else if (s.reverts.length >= 2) {
    decision = "Delay";
    rule("rec.delay.unstable", "Unstable batch", `${s.reverts.length} reverts in one release. Stabilise before shipping.`);
  } else if (risk >= 35 || confidence < 50 || rollback >= 50 || blast >= 50) {
    decision = "Approve with conditions";
    const why = [risk >= 35 && `risk ${risk} ≥ 35`, confidence < 50 && `confidence ${confidence} < 50`, rollback >= 50 && `rollback ${rollback} ≥ 50`, blast >= 50 && `blast radius ${blast} ≥ 50`].filter(Boolean).join(", ");
    rule("rec.conditions", "Approve with conditions", `Thresholds met: ${why}.`);
  } else {
    decision = "Approve";
    rule("rec.approve", "Approve", `Risk ${risk}, rollback ${rollback} and blast radius ${blast} are all below their thresholds.`);
  }
  const finalConditions = decision === "Approve" ? [] : [...new Set(conditions)];
  const recSummary =
    decision === "Approve"
      ? "Safe to deploy with the standard process."
      : decision === "Block"
        ? `Do not deploy. Resolve ${finalConditions.length ? "the listed items" : "the blocking issues"} and re-assess.`
        : decision === "Delay"
          ? "Postpone deployment until the timing or stability issue is resolved."
          : `Deploy once ${plural(finalConditions.length, "condition is", "conditions are")} met.`;

  return {
    risk: { score: risk, level: riskLevel(risk), summary: topDrivers(L.items, risk) },
    confidence: { score: confidence, level: confidenceLevel(confidence), summary: confidenceSummary(L.items, confidence) },
    businessImpact: { score: business, level: impactLevel(business), summary: businessSummary },
    technicalImpact: { score: technical, level: impactLevel(technical), summary: technicalSummary },
    blastRadius: { score: blast, level: blastLevel(blast), summary: blastSummary, components },
    rollback: { score: rollback, level: rollbackLevel(rollback), summary: rollbackSummary, strategy },
    recommendation: { decision, conditions: finalConditions, summary: recSummary },
    explanations: L.items,
  };
}

function topDrivers(items: Explanation[], risk: number) {
  const drivers = items
    .filter((e) => e.dimension === "risk" && e.key !== "risk.base" && e.points > 0)
    .sort((a, b) => b.points - a.points || a.key.localeCompare(b.key))
    .slice(0, 3)
    .map((e) => `${e.label.toLowerCase()} (+${e.points})`);
  return drivers.length ? `${riskLevel(risk)} risk, driven by ${drivers.join(", ")}.` : `${riskLevel(risk)} risk. No significant risk drivers detected.`;
}

function confidenceSummary(items: Explanation[], c: number) {
  const gaps = items
    .filter((e) => e.dimension === "confidence" && e.points < 0)
    .sort((a, b) => a.points - b.points || a.key.localeCompare(b.key))
    .slice(0, 2)
    .map((e) => e.label.toLowerCase());
  return `${confidenceLevel(c)} confidence${gaps.length ? `, limited by ${gaps.join(" and ")}` : ""}.`;
}

export { categoryById };
