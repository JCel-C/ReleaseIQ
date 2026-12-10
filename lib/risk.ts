import type { CheckStatus, PolicyCheck, Release, ReleaseSignals, RiskAssessment, RiskFactor, RiskLevel } from "./types";

/**
 * Release Steward risk engine.
 *
 * Deliberately deterministic and explainable: every point in the score traces
 * back to a signal and a piece of evidence. The LLM layer (lib/ai.ts) explains
 * and recommends on top of this. It never invents the score.
 */

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function levelFor(score: number): RiskLevel {
  if (score >= 75) return "Critical";
  if (score >= 55) return "High";
  if (score >= 30) return "Medium";
  return "Low";
}

export function assessRisk(s: ReleaseSignals): RiskAssessment {
  const f: RiskFactor[] = [];
  const add = (key: string, label: string, impact: number, evidence: string) => {
    const rounded = Math.round(impact);
    if (rounded !== 0) f.push({ key, label, impact: rounded, direction: rounded > 0 ? "increase" : "decrease", evidence });
  };

  add("size", "Change size", clamp(s.linesChanged / 250, 0, 15), `${s.linesChanged.toLocaleString()} lines across ${s.filesChanged} files`);
  if (s.testCoverage < 80) add("coverage", "Test coverage", clamp((80 - s.testCoverage) * 0.6, 0, 12), `${s.testCoverage}% coverage (target 80%)`);
  if (s.coverageDelta < 0) add("coverageDelta", "Coverage regression", clamp(-s.coverageDelta * 2, 0, 6), `Coverage dropped ${Math.abs(s.coverageDelta)} pts vs. last release`);
  add("failingTests", "Failing tests", clamp(s.failingTests * 4, 0, 12), `${s.failingTests} failing test${s.failingTests === 1 ? "" : "s"} on release branch`);
  add("flaky", "Flaky tests", clamp(s.flakyTests, 0, 4), `${s.flakyTests} flaky tests quarantined`);
  add("criticalVulns", "Critical vulnerabilities", clamp(s.criticalVulns * 20, 0, 40), `${s.criticalVulns} critical CVE${s.criticalVulns === 1 ? "" : "s"} in dependencies`);
  add("highVulns", "High vulnerabilities", clamp(s.highVulns * 3, 0, 9), `${s.highVulns} high-severity findings`);
  add("migrations", "Database migrations", clamp(s.dbMigrations * 6, 0, 12), `${s.dbMigrations} schema migration${s.dbMigrations === 1 ? "" : "s"}`);
  add("config", "Config changes", clamp(s.configChanges * 1.5, 0, 6), `${s.configChanges} runtime config changes`);
  add("blast", "Downstream dependencies", clamp(s.dependentServices * 1.2, 0, 10), `${s.dependentServices} services depend on this one`);
  if (s.infraChanges) add("infra", "Infrastructure changes", 8, "Terraform / Helm changes included");
  if (s.deployWindowConflict) add("window", "Deploy window conflict", 10, "Scheduled inside a peak-traffic window");
  add("incidents", "Recent incident history", clamp(s.incidentsLast30d * 3, 0, 9), `${s.incidentsLast30d} incident${s.incidentsLast30d === 1 ? "" : "s"} on this service in 30 days`);
  if (s.authorFamiliarity < 50) add("familiarity", "Low code familiarity", clamp((50 - s.authorFamiliarity) * 0.2, 0, 8), `Authors have ${s.authorFamiliarity}% familiarity with touched code`);
  add("flags", "Feature-flag coverage", -clamp(s.featureFlagged * 0.15, 0, 12), `${s.featureFlagged}% of changed code is behind flags`);

  const score = clamp(Math.round(8 + f.reduce((sum, x) => sum + x.impact, 0)), 0, 100);
  f.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  return { score, level: levelFor(score), factors: f };
}

/** Governance policies evaluated against signals. In production these come from a policy-as-code repo. */
export function evaluatePolicies(s: ReleaseSignals, env: Release["environment"], service = ""): PolicyCheck[] {
  const check = (id: string, name: string, category: PolicyCheck["category"], status: CheckStatus, detail: string): PolicyCheck => ({ id, name, category, status, detail });
  const prod = env === "Production";
  const pciScope = ["payments-api", "ledger-core", "checkout-web", "identity-svc"].includes(service);
  return [
    check("tests", "All required tests pass", "Quality", s.failingTests === 0 ? "pass" : "fail", s.failingTests === 0 ? "1,284 tests passed" : `${s.failingTests} failing on release branch`),
    check("coverage", "Coverage ≥ 80%", "Quality", s.testCoverage >= 80 ? "pass" : s.testCoverage >= 70 ? "warn" : "fail", `${s.testCoverage}% line coverage`),
    check("sast", "No critical vulnerabilities", "Security", s.criticalVulns === 0 ? "pass" : "fail", s.criticalVulns === 0 ? "Snyk + CodeQL clean" : `${s.criticalVulns} critical finding(s)`),
    check("high", "High vulns triaged", "Security", s.highVulns <= 2 ? "pass" : "warn", `${s.highVulns} high-severity open`),
    check("cab", "Change approval (CAB) for prod", "Compliance", prod ? "warn" : "pass", prod ? "Awaiting required approvers" : "Not required outside production"),
    check("ticket", "Linked change tickets", "Compliance", "pass", "All PRs reference a Jira ticket"),
    check("sod", "Segregation of duties (SOX)", "Compliance", "pass", "Authors and approvers are different people"),
    check("pci", "PCI-DSS scope review", "Compliance", pciScope && prod ? (s.dbMigrations > 0 || s.criticalVulns > 0 ? "warn" : "pass") : "pass", pciScope ? (s.dbMigrations > 0 || s.criticalVulns > 0 ? "Cardholder-data system changed: QSA evidence required" : "In scope · no CDE-impacting changes") : "Out of scope"),
    check("dora", "DORA ICT change record", "Compliance", "pass", prod ? "Change record RFC filed automatically" : "Not required outside production"),
    check("window", "Deploy window compliant", "Operational", s.deployWindowConflict ? "fail" : "pass", s.deployWindowConflict ? "Overlaps peak-traffic window" : "Within approved window"),
    check("rollback", "Rollback plan verified", "Operational", s.dbMigrations > 0 ? "warn" : "pass", s.dbMigrations > 0 ? "Migrations need a tested down-script" : "Stateless rollback available"),
  ];
}
