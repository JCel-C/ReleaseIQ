import type { Assessment } from "../engine/types";
import type { ReleaseFeatures } from "./types";

/** Fingerprint from a Release Intelligence assessment (deterministic). */
export function featuresFromAssessment(a: Assessment, service: string): ReleaseFeatures {
  const s = a.signals;
  return {
    service,
    categories: { ...s.categories },
    riskRules: [...new Set(a.explanations.filter((e) => e.dimension === "risk" && e.points > 0 && e.key !== "risk.base" && !e.key.startsWith("risk.volume")).map((e) => e.key))].sort(),
    components: [...new Set([...s.scopes, ...a.blastRadius.components.map((c) => c.toLowerCase())])].sort(),
    commits: s.commitCount,
    pulls: s.pullCount,
    authors: s.authorCount,
    semverBump: s.semverBump,
    riskScore: a.risk.score,
    weekend: [0, 5, 6].includes(s.publishedWeekday),
  };
}

/** Rule key → readable trait, for "shared traits" explanations. */
export const RULE_LABEL: Record<string, string> = {
  "risk.change.migration": "database migrations",
  "risk.change.payments": "payments changes",
  "risk.change.auth": "auth changes",
  "risk.change.security": "security-sensitive changes",
  "risk.change.infra": "infrastructure changes",
  "risk.change.config": "config changes",
  "risk.change.dependency": "dependency upgrades",
  "risk.change.api": "API contract changes",
  "risk.change.customer": "customer-facing changes",
  "risk.change.data": "data-processing changes",
  "risk.change.performance": "performance/concurrency changes",
  "risk.change.shared": "shared-module changes",
  "risk.breaking": "breaking changes",
  "risk.destructive": "destructive data operations",
  "risk.process.unlinked": "commits without a reviewed PR",
  "risk.process.fast_merge": "fast-merged PRs",
  "risk.process.undocumented": "undocumented PRs",
  "risk.stability.reverts": "reverts",
  "risk.stability.hotfix": "hotfix changes",
  "risk.people.first_time": "first-time contributors",
  "risk.people.many": "many contributors",
  "risk.people.concentrated": "a single author",
  "risk.timing.weekend": "a late-week release",
  "risk.timing.hours": "an out-of-hours release",
  "risk.cadence.big_batch": "a long gap since the previous release",
  "risk.cadence.rapid": "a rapid follow-up release",
  "risk.semver.major": "a major version",
  "risk.notes.missing": "missing release notes",
};
