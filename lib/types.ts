// Core domain model for Release Steward.
// Everything the UI renders is derived from these types, so swapping the mock
// data layer for real integrations (GitHub, CI, Jira, PagerDuty) touches lib/ only.

export type Environment = "Production" | "Staging" | "QA";

export type ReleaseStatus =
  | "Pending approval"
  | "In review"
  | "Approved"
  | "Blocked"
  | "Deployed"
  | "Rolled back";

export type RiskLevel = "Low" | "Medium" | "High" | "Critical";

export type Recommendation = "Approve" | "Approve with conditions" | "Block";

export type CheckStatus = "pass" | "warn" | "fail";

export interface Person {
  name: string;
  initials: string;
  role: string;
}

/** Raw engineering signals collected for a release. These feed the risk engine. */
export interface ReleaseSignals {
  commits: number;
  pullRequests: number;
  filesChanged: number;
  linesChanged: number;
  testCoverage: number; // %
  coverageDelta: number; // percentage points vs. previous release
  failingTests: number;
  flakyTests: number;
  criticalVulns: number;
  highVulns: number;
  dbMigrations: number;
  configChanges: number;
  dependentServices: number;
  infraChanges: boolean;
  featureFlagged: number; // % of changed code behind flags
  authorFamiliarity: number; // 0-100, how familiar authors are with touched code
  incidentsLast30d: number; // for this service
  deployWindowConflict: boolean; // overlaps a change freeze / peak traffic
}

export interface PolicyCheck {
  id: string;
  name: string;
  category: "Quality" | "Security" | "Compliance" | "Operational";
  status: CheckStatus;
  detail: string;
}

export interface Approval {
  approver: Person;
  team: string;
  status: "approved" | "pending" | "rejected";
  at?: string;
  comment?: string;
}

export interface TimelineEvent {
  at: string;
  kind: "created" | "build" | "scan" | "ai" | "approval" | "deploy" | "alert";
  title: string;
  detail?: string;
  actor?: string;
}

export interface ChangeItem {
  id: string; // PR number
  title: string;
  author: string;
  risk: RiskLevel;
  area: string;
  additions: number;
  deletions: number;
}

export interface Release {
  id: string;
  name: string;
  version: string;
  service: string;
  team: string;
  environment: Environment;
  status: ReleaseStatus;
  owner: Person;
  createdAt: string;
  scheduledFor: string;
  summary: string;
  tickets: string[];
  signals: ReleaseSignals;
  policyChecks: PolicyCheck[];
  approvals: Approval[];
  timeline: TimelineEvent[];
  changes: ChangeItem[];
}

/** Output of the risk engine (deterministic, explainable). */
export interface RiskFactor {
  key: string;
  label: string;
  impact: number; // points contributed to the 0-100 score
  direction: "increase" | "decrease";
  evidence: string;
}

export interface RiskAssessment {
  score: number; // 0-100
  level: RiskLevel;
  factors: RiskFactor[];
}

/** Output of the AI analysis layer (LLM in production, templated in the MVP). */
export interface AIAnalysis {
  releaseId: string;
  recommendation: Recommendation;
  confidence: number; // 0-100
  headline: string;
  narrative: string;
  conditions: string[];
  mitigations: { title: string; detail: string; effort: "Low" | "Medium" | "High"; riskReduction: number }[];
  blastRadius: { service: string; dependency: "direct" | "indirect"; usersAffected: string }[];
  similarIncidents: { id: string; title: string; date: string; similarity: number; outcome: string }[];
  suggestedQuestions: { q: string; a: string }[];
}
