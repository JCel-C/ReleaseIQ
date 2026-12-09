/**
 * Release Intelligence Engine: public types.
 *
 * Every number the engine produces is backed by `Explanation` rows that say which rule
 * fired, how many points it contributed and which PRs/commits are the evidence.
 */

import type { RiskNarrative } from "./narrative";

// 1.1.0: adds Risk Explanation v2 (narrative). 1.2.0: pull-request mode; "expand/contract" no longer read as an API contract.
// 1.3.0: commit trailers/URLs ignored; "author(ed)" no longer auth; descriptions count only on repeated mentions; tighter dependency rule.
// 1.4.0: test results and coverage uploaded from CI (failing tests, low coverage, passing suites).
// Bumping re-assesses every release on the next run.
export const ENGINE_VERSION = "1.4.0";

export type Dimension = "risk" | "confidence" | "business_impact" | "technical_impact" | "blast_radius" | "rollback" | "recommendation";

export type RiskLevel = "Low" | "Medium" | "High" | "Critical";
export type ConfidenceLevel = "Low" | "Medium" | "High";
export type ImpactLevel = "Low" | "Moderate" | "High" | "Critical";
export type BlastLevel = "Contained" | "Moderate" | "Wide" | "Extensive";
export type RollbackLevel = "Low" | "Medium" | "High" | "Very high";
export type Recommendation = "Approve" | "Approve with conditions" | "Delay" | "Block";

/** Inputs, already loaded from the local DB (lib/engine/context.ts). */
export interface PullInput {
  number: number;
  title: string;
  body: string | null;
  labels: string[];
  author: string | null;
  headRef: string | null;
  baseRef: string | null;
  mergeCommitSha: string | null;
  createdAt: string;
  mergedAt: string; // only merged PRs are attributed to releases
  draft: boolean;
}

export interface CommitInput {
  sha: string;
  message: string;
  author: string | null; // login, else name
  committedAt: string;
  parentCount: number;
}

export interface ReleaseInput {
  id: number;
  tagName: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string; // published_at, falling back to created_at
}

export interface ReleaseContext {
  repository: { id: number; fullName: string; defaultBranch: string };
  release: ReleaseInput;
  previous: ReleaseInput | null;
  /** (previous.publishedAt, release.publishedAt]; start is null for the first release. */
  window: { start: string | null; end: string };
  pulls: PullInput[];
  commits: CommitInput[];
  /** Authors seen on the default branch before the window (for first-time-contributor detection). */
  priorAuthors: Set<string>;
  /** Earliest commit timestamp we hold for this repo: tells us if the window is fully covered. */
  oldestImportedCommitAt: string | null;
  /** "pull_request" = reviewing an open PR (GitHub Action): timing and cadence rules don't apply. Default "release". */
  kind?: "release" | "pull_request";
  /** Commits known to belong to an attributed PR even without a "(#123)" reference (e.g. a PR's own commits). */
  linkedShas?: string[];
  /** Test reports uploaded from CI for the change's latest tested commit, one per suite (lib/testresults). Absent = none uploaded. */
  tests?: TestEvidence;
}

/** One suite's latest uploaded results (tests and/or coverage) for the change. */
export interface TestSuiteEvidence {
  suite: string;
  sha: string;
  tests: number | null;
  failed: number | null;
  skipped: number | null;
  /** Line coverage, 0-100, one decimal. */
  lineCoverage: number | null;
  branchCoverage: number | null;
  failing: { name: string; classname: string | null }[];
}

export interface TestEvidence {
  suites: TestSuiteEvidence[];
}

/** A change (PR or commit) that matched a rule. Stored as evidence. */
export interface Evidence {
  kind: "pull" | "commit" | "release" | "test";
  ref: string; // "#123", short sha, tag, or test suite
  title: string;
}

export interface Explanation {
  dimension: Dimension;
  key: string; // stable rule id, e.g. "risk.change.migration"
  label: string;
  points: number; // contribution to the dimension score (negative = reduces)
  maxPoints: number | null; // cap for this rule, null if uncapped / not applicable
  rationale: string; // human-readable why
  evidence: Evidence[];
}

export interface DimensionResult<L extends string> {
  score: number; // 0-100 (risk is 1-100)
  level: L;
  summary: string;
}

export interface Assessment {
  engineVersion: string;
  inputHash: string;
  releaseId: number;
  tagName: string;
  risk: DimensionResult<RiskLevel>;
  confidence: DimensionResult<ConfidenceLevel>;
  businessImpact: DimensionResult<ImpactLevel>;
  technicalImpact: DimensionResult<ImpactLevel>;
  blastRadius: DimensionResult<BlastLevel> & { components: string[] };
  rollback: DimensionResult<RollbackLevel> & { strategy: string };
  recommendation: { decision: Recommendation; conditions: string[]; summary: string };
  summary: string;
  signals: SignalSnapshot;
  explanations: Explanation[];
  attributed: { pulls: number[]; commits: string[] };
  /** Risk Explanation v2: audience-ready narrative (CTO, Release Manager, Auditor, Compliance). */
  narrative: RiskNarrative;
}

/** Flat numeric/boolean view of the extracted signals, persisted for audit and analytics. */
export interface SignalSnapshot {
  pullCount: number;
  commitCount: number;
  authorCount: number;
  firstTimeAuthors: number;
  daysSincePrevious: number | null;
  semverBump: "major" | "minor" | "patch" | "prerelease" | "unknown";
  categories: Record<string, number>; // category id → number of matching changes
  breakingChanges: number;
  reverts: number;
  hotfixes: number;
  unlinkedCommitRatio: number;
  fastMergedPulls: number;
  undocumentedPullRatio: number;
  flaggedChanges: number;
  testChanges: number;
  scopes: string[];
  publishedWeekday: number; // 0=Sun (UTC)
  publishedHourUtc: number;
  windowCovered: boolean;
  /** Totals of the test results uploaded from CI; null when none were uploaded (absent on assessments before engine 1.4.0). */
  testResults?: TestTotals | null;
}

export interface TestTotals {
  suites: number;
  tests: number;
  failed: number;
  skipped: number;
  /** Line coverage across the suites that reported it, 0-100; null when none did. */
  lineCoverage: number | null;
}
