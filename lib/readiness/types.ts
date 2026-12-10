import type { PlanKind, PlanState } from "../workitems/planParse";
import type { TrackerKind, WorkLevel } from "../workitems/refs";

/** Release readiness per sprint, fix version or iteration. Browser-safe: no database imports. */

export type Verdict = "Ready" | "At risk" | "Not ready" | "Done" | "No items";
export type GateStatus = "Compliant" | "Needs action" | "Blocked";

export interface PlanSummary {
  id: string; // "jira:version:10010", "azure:iteration:Payments\Sprint 12"
  tracker: TrackerKind;
  kind: PlanKind;
  name: string;
  project: string | null;
  state: PlanState;
  startDate: string | null;
  endDate: string | null;
  url: string | null;
  items: number;
  membersFetchedAt: string | null;
}

/** A pull request (or release) carrying work in the plan. */
export interface ChangeLink {
  type: "pr" | "release";
  label: string; // "PR #42" / "v2.4.0"
  title: string;
  repository: string;
  href: string; // Release Details, or GitHub when Release Steward hasn't assessed it
  state: "open" | "merged" | "released" | "closed";
  riskScore: number | null;
  riskLevel: string | null;
  decision: string | null;
  gate: GateStatus | null;
  pendingApprovals: number;
  testsFailed: number | null;
  /** For a merged pull request: the release it shipped in. */
  release: { label: string; href: string } | null;
}

export interface PlanItem {
  key: string;
  label: string; // PAY-12 / AB#123
  title: string;
  type: string;
  level: WorkLevel;
  status: string;
  statusCategory: "todo" | "doing" | "done";
  url: string;
  changes: ChangeLink[];
}

export interface ReadinessReason {
  severity: "blocker" | "warning" | "note";
  text: string;
  /** Items or changes the reason is about (labels). */
  refs: string[];
}

export interface Readiness {
  plan: PlanSummary;
  verdict: Verdict;
  summary: string;
  daysLeft: number | null;
  progress: { total: number; done: number; doing: number; todo: number; pct: number };
  code: {
    itemsWithCode: number;
    doneWithoutCode: number;
    openChanges: number;
    merged: number;
    released: number;
    blocked: number;
    needsAction: number;
    pendingApprovals: number;
    highRisk: number;
    failingTests: number;
  };
  highestRisk: ChangeLink | null;
  reasons: ReadinessReason[];
  items: PlanItem[];
  /** Releases carrying this plan's work, plus releases whose tag matches a fix version's name. */
  releases: ChangeLink[];
}
