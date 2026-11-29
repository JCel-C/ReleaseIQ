import { CATEGORIES } from "../engine/taxonomy";
import type { Release } from "../types";
import type { IncidentLink, MemoryEntry, Outcome, ReleaseFeatures } from "./types";

/**
 * Demo release memory for the sample releases (fictional Contoso Bank).
 * Same shape as real memory, so the similarity engine and UI paths are identical.
 */

type F = Partial<ReleaseFeatures> & Pick<ReleaseFeatures, "service">;
const feat = (f: F): ReleaseFeatures => ({ categories: {}, riskRules: [], components: [], commits: 20, pulls: 5, authors: 3, semverBump: "minor", riskScore: 30, weekend: false, ...f });
const ok = (evidence = "No revert or hotfix release within 7 days"): Outcome => ({ status: "success", source: "inferred", confidence: 0.5, evidence: [evidence] });
const manual = (status: Outcome["status"], notes: string): Outcome => ({ status, source: "manual", confidence: 1, evidence: ["Recorded manually"], notes });
const inc = (id: number, externalRef: string, title: string, severity: IncidentLink["severity"], startedAt: string, minutes: number, summary: string): IncidentLink => ({ id, externalRef, title, severity, relation: "caused", startedAt, customerImpactMinutes: minutes, summary });
const entry = (releaseId: string, service: string, tag: string, publishedAt: string, risk: number, level: string, rec: string, f: Omit<F, "service">, outcome: Outcome | null, incidents: IncidentLink[] = []): MemoryEntry => ({
  releaseId,
  service,
  tag,
  publishedAt,
  decision: { riskScore: risk, riskLevel: level, confidence: 80, recommendation: rec, engineVersion: "1.1.0", summary: `${service} ${tag}` },
  features: feat({ service, riskScore: risk, ...f }),
  outcome,
  incidents,
});

export const demoMemory: MemoryEntry[] = [
  entry("pay-470", "payments-api", "v4.7.0", "2026-08-14T08:00:00Z", 64, "High", "Approve with conditions",
    { categories: { migration: 2, payments: 6, data: 1 }, riskRules: ["risk.change.migration", "risk.change.payments", "risk.change.data", "risk.process.unlinked"], components: ["settlement", "db"], commits: 41, pulls: 8 },
    manual("rolled_back", "Rolled back after duplicate settlement postings."),
    [inc(1, "INC-1043", "Settlement double-posting after schema migration", "SEV1", "2026-08-14T09:12:00Z", 42, "Migration ran before dual-write was enabled. Use expand/contract and a reconciliation canary.")]),
  entry("pay-430", "payments-api", "v4.3.0", "2026-05-03T09:00:00Z", 48, "Medium", "Approve with conditions",
    { categories: { dependency: 2, payments: 3, api: 2 }, riskRules: ["risk.change.dependency", "risk.change.payments", "risk.change.api"], components: ["webhooks", "deps"], commits: 18, pulls: 4 },
    manual("hotfixed", "Hotfix v4.3.1 restored webhook verification."),
    [inc(2, "INC-0988", "Stripe SDK upgrade changed webhook signature handling", "SEV2", "2026-05-03T10:05:00Z", 18, "SDK major upgrade changed signature verification. Pin SDK versions and add webhook contract tests.")]),
  entry("pay-400", "payments-api", "v4.0.0", "2026-02-20T17:30:00Z", 57, "High", "Approve with conditions",
    { categories: { payments: 5, performance: 2, config: 1 }, riskRules: ["risk.change.payments", "risk.change.performance", "risk.change.config", "risk.timing.weekend", "risk.timing.hours", "risk.semver.major"], components: ["settlement", "fx"], commits: 52, pulls: 10, semverBump: "major", weekend: true },
    manual("rolled_back", "Deployed Friday evening into peak traffic."),
    [inc(3, "INC-0911", "Friday-evening deploy hit peak traffic, p99 latency breach", "SEV2", "2026-02-20T18:10:00Z", 25, "No deploy-window policy. Block late-week releases for payments and canary under load.")]),
  entry("pay-490", "payments-api", "v4.9.0", "2026-09-22T09:00:00Z", 28, "Low", "Approve",
    { categories: { payments: 2, config: 1 }, riskRules: ["risk.change.payments", "risk.change.config"], components: ["refunds"], commits: 9, pulls: 3, semverBump: "minor" }, ok()),
  entry("pay-4110", "payments-api", "v4.11.0", "2026-11-18T10:00:00Z", 34, "Medium", "Approve with conditions",
    { categories: { payments: 3, migration: 1 }, riskRules: ["risk.change.payments", "risk.change.migration"], components: ["settlement", "db"], commits: 22, pulls: 5 },
    manual("success", "Expand/contract migration with reconciliation canary, no issues.")),
  entry("id-260", "identity-svc", "v2.6.0", "2026-07-09T08:30:00Z", 55, "High", "Approve with conditions",
    { categories: { auth: 4, api: 1 }, riskRules: ["risk.change.auth", "risk.change.api", "risk.process.fast_merge"], components: ["sessions", "auth"], commits: 30, pulls: 6 },
    manual("incident", "Mobile users logged out after token rotation."),
    [inc(4, "INC-1012", "Token rotation logged out all mobile users", "SEV1", "2026-07-09T09:00:00Z", 70, "Refresh-token rotation broke older app versions. Roll out by client version, behind a flag.")]),
  entry("id-270", "identity-svc", "v2.7.0", "2026-10-01T09:00:00Z", 31, "Medium", "Approve with conditions",
    { categories: { auth: 2, security: 1 }, riskRules: ["risk.change.auth", "risk.change.security"], components: ["auth"], commits: 12, pulls: 3 }, ok()),
  entry("rel-2475", "ledger-core", "v6.0.0", "2026-11-28T06:00:00Z", 58, "High", "Approve with conditions",
    { categories: { migration: 1, payments: 2, performance: 2, config: 1 }, riskRules: ["risk.change.migration", "risk.change.payments", "risk.change.performance", "risk.change.config", "risk.semver.major", "risk.timing.weekend"], components: ["posting", "db"], commits: 61, pulls: 11, semverBump: "major", weekend: true },
    manual("rolled_back", "Auto-rollback: p99 latency +340% on /ledger/post."),
    [inc(5, "INC-1101", "Connection pool exhaustion under load", "SEV2", "2026-11-28T06:41:00Z", 36, "Connection pool rewrite wasn't load-tested. Load-test pool changes and stage traffic.")]),
  entry("led-530", "ledger-core", "v5.3.0", "2026-11-02T10:00:00Z", 30, "Medium", "Approve with conditions",
    { categories: { payments: 1, performance: 1 }, riskRules: ["risk.change.payments", "risk.change.performance"], components: ["posting"], commits: 14, pulls: 4 }, ok()),
  entry("chk-920", "checkout-web", "v9.2.0", "2026-10-20T09:00:00Z", 33, "Medium", "Approve with conditions",
    { categories: { customer: 3, api: 1, payments: 1 }, riskRules: ["risk.change.customer", "risk.change.api", "risk.change.payments"], components: ["checkout"], commits: 19, pulls: 5 }, ok()),
  entry("prc-200", "pricing-engine", "v2.0.0", "2026-09-01T09:00:00Z", 45, "Medium", "Approve with conditions",
    { categories: { migration: 1, payments: 2 }, riskRules: ["risk.change.migration", "risk.change.payments", "risk.people.first_time", "risk.semver.major"], components: ["rules", "db"], commits: 24, pulls: 4, semverBump: "major" },
    { status: "hotfixed", source: "inferred", confidence: 0.65, evidence: ["v2.0.1 followed 20h later as a patch release", "fix: urgent discount rounding"] }),
  entry("not-1180", "notifications", "v1.18.0", "2026-11-04T10:00:00Z", 12, "Low", "Approve", { categories: { customer: 2 }, riskRules: ["risk.change.customer"], components: ["channels"], commits: 8, pulls: 2 }, ok()),
  entry("bff-540", "mobile-bff", "v5.4.0", "2026-11-10T09:00:00Z", 18, "Low", "Approve", { categories: { customer: 1, api: 1 }, riskRules: ["risk.change.customer", "risk.change.api"], components: ["orders"], commits: 7, pulls: 2 }, ok()),
  entry("srch-310", "search-indexer", "v3.1.0", "2026-10-12T09:00:00Z", 26, "Low", "Approve", { categories: { data: 1, performance: 1 }, riskRules: ["risk.change.data", "risk.change.performance"], components: ["jobs"], commits: 10, pulls: 2 }, ok()),
  entry("dp-040", "data-pipeline", "v0.40.0", "2026-10-28T09:00:00Z", 15, "Low", "Approve", { categories: { data: 1 }, riskRules: ["risk.change.data"], components: ["models"], commits: 6, pulls: 1 }, ok()),
];

/** Fingerprint for a sample (mock) release, using the same taxonomy as the engine. */
export function featuresFromMock(r: Release, riskScore: number): ReleaseFeatures {
  const texts = r.changes.map((c) => `${c.title} ${c.area}`);
  const categories: Record<string, number> = {};
  for (const c of CATEGORIES) {
    const n = texts.filter((t) => c.pattern.test(t)).length;
    if (n) categories[c.id] = n;
  }
  if (r.signals.dbMigrations) categories.migration = Math.max(categories.migration ?? 0, r.signals.dbMigrations);
  if (r.signals.configChanges) categories.config = Math.max(categories.config ?? 0, 1);
  if (r.signals.infraChanges) categories.infra = Math.max(categories.infra ?? 0, 1);
  if (r.signals.criticalVulns || r.signals.highVulns > 2) categories.security = Math.max(categories.security ?? 0, 1);
  const riskRules = Object.keys(categories).map((k) => `risk.change.${k}`);
  if (r.signals.deployWindowConflict) riskRules.push("risk.timing.weekend");
  if (r.signals.authorFamiliarity < 50) riskRules.push("risk.people.first_time");
  const m = r.version.match(/(\d+)\.(\d+)\.(\d+)/);
  const semverBump = !m ? "unknown" : +m[3] > 0 ? "patch" : +m[2] > 0 ? "minor" : "major";
  if (semverBump === "major") riskRules.push("risk.semver.major");
  return {
    service: r.service,
    categories,
    riskRules: [...new Set(riskRules)].sort(),
    components: [...new Set(r.changes.map((c) => c.area.split("/")[0].toLowerCase()).filter((a) => a && !a.includes(".")))].sort(),
    commits: r.signals.commits,
    pulls: r.signals.pullRequests,
    authors: new Set(r.changes.map((c) => c.author)).size,
    semverBump,
    riskScore,
    weekend: r.signals.deployWindowConflict,
  };
}
