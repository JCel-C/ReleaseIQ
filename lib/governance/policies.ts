import type { Assessment } from "../engine/types";

/**
 * Release policies: deterministic rules evaluated against an assessment (and, inside the app,
 * its approvals). Pure, so the same catalogue runs in the app, in the PR review Action and in
 * the delivery documents.
 */

export type PolicyMode = "block" | "warn" | "off";
export type PolicyCategory = "Risk" | "Approvals" | "Change control" | "Operational";
/** Raw rule result: pending = can be satisfied by an action (e.g. an approval). */
export type RuleStatus = "pass" | "fail" | "pending" | "na";
/** Result after applying the policy mode. */
export type PolicyOutcome = "pass" | "blocked" | "warning" | "action" | "na" | "off";
export type GateStatus = "Compliant" | "Needs action" | "Blocked";

export interface ApprovalState {
  role: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
}

export interface PolicyContext {
  assessment: Assessment;
  kind: "release" | "pr";
  /** Author of the change (PR author / release author), for segregation of duties. */
  author?: string | null;
  /** Current approvals for this assessment. Undefined where approvals aren't tracked (PR Action). */
  approvals?: ApprovalState[];
  /** Pull requests that reference a Jira / Azure Boards work item (lib/workitems). Undefined where unknown. */
  traceability?: { linked: number; total: number } | null;
  /** Latest CI/CD run per pipeline for the change's commits (lib/pipelines). Undefined where unknown. */
  pipelines?: { runs: number; passed: number; failed: number; running: number } | null;
}

export interface PolicyParam {
  key: string;
  label: string;
  default: number;
  min: number;
  max: number;
  unit?: string;
}

export interface PolicyDef {
  key: string;
  name: string;
  description: string;
  category: PolicyCategory;
  defaultMode: PolicyMode;
  params: PolicyParam[];
  evaluate(ctx: PolicyContext, p: Record<string, number>): { status: RuleStatus; detail: string };
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const control = (a: Assessment, id: string) => a.narrative.auditNarrative.controls.find((c) => c.id === id);

export const POLICIES: PolicyDef[] = [
  {
    key: "max-risk",
    name: "Risk within appetite",
    description: "The risk score must stay below the organisation's risk appetite.",
    category: "Risk",
    defaultMode: "block",
    params: [{ key: "max", label: "Maximum risk score", default: 70, min: 10, max: 100, unit: "/100" }],
    evaluate: ({ assessment: a }, p) =>
      a.risk.score >= p.max ? { status: "fail", detail: `Risk ${a.risk.score}/100 is at or above the limit of ${p.max}.` } : { status: "pass", detail: `Risk ${a.risk.score}/100 is below ${p.max}.` },
  },
  {
    key: "engine-recommendation",
    name: "Engine does not recommend Block or Delay",
    description: "Ship only when the Release Intelligence Engine recommends Approve or Approve with conditions.",
    category: "Risk",
    defaultMode: "block",
    params: [],
    evaluate: ({ assessment: a }) =>
      a.recommendation.decision === "Block" || a.recommendation.decision === "Delay"
        ? { status: "fail", detail: `Recommendation is ${a.recommendation.decision}: ${a.recommendation.summary}` }
        : { status: "pass", detail: `Recommendation is ${a.recommendation.decision}.` },
  },
  {
    key: "min-confidence",
    name: "Enough evidence to decide",
    description: "Low confidence means too little data to trust the score; get more evidence or review manually.",
    category: "Risk",
    defaultMode: "warn",
    params: [{ key: "min", label: "Minimum confidence", default: 40, min: 5, max: 100, unit: "/100" }],
    evaluate: ({ assessment: a }, p) =>
      a.confidence.score < p.min ? { status: "fail", detail: `Confidence ${a.confidence.score}/100 is below ${p.min}. ${a.confidence.summary}` } : { status: "pass", detail: `Confidence ${a.confidence.score}/100.` },
  },
  {
    key: "approvals-complete",
    name: "Required approvals complete",
    description: "Every role the assessment calls for (Security, DBA, Platform, CAB, …) has approved this exact assessment.",
    category: "Approvals",
    defaultMode: "block",
    params: [],
    evaluate: ({ approvals }) => {
      if (!approvals) return { status: "na", detail: "Approvals are tracked in Release Steward." };
      if (!approvals.length) return { status: "pass", detail: "No approvals required for this change." };
      const rejected = approvals.filter((x) => x.status === "rejected");
      const pending = approvals.filter((x) => x.status === "pending");
      if (rejected.length) return { status: "fail", detail: `Rejected by ${rejected.map((r) => `${r.role} (${r.decidedBy})`).join(", ")}.` };
      if (pending.length) return { status: "pending", detail: `Waiting for ${pending.map((r) => r.role).join(", ")}.` };
      return { status: "pass", detail: `${approvals.length} of ${approvals.length} approvals given.` };
    },
  },
  {
    key: "segregation-of-duties",
    name: "Segregation of duties",
    description: "The author of a change may not approve it (SOX / ISO 27001 A.5.3).",
    category: "Approvals",
    defaultMode: "warn",
    params: [],
    evaluate: ({ approvals, author }) => {
      if (!approvals || !author) return { status: "na", detail: "Checked against approvals recorded in Release Steward." };
      const self = approvals.filter((x) => x.status === "approved" && x.decidedBy?.toLowerCase() === author.toLowerCase());
      return self.length ? { status: "fail", detail: `${author} approved their own change as ${self.map((s) => s.role).join(", ")}.` } : { status: "pass", detail: `No approvals by the author (${author}).` };
    },
  },
  {
    key: "rollback-plan",
    name: "Rollback plan signed off",
    description: "Changes that can't simply be redeployed (migrations, data, infrastructure) need a rollback plan approved before release.",
    category: "Change control",
    defaultMode: "warn",
    params: [],
    evaluate: ({ assessment: a, approvals }) => {
      const c = control(a, "rollback_plan");
      if (!c || c.status === "Satisfied") return { status: "pass", detail: c?.detail ?? "Redeploying the previous version is enough." };
      if (approvals?.length && approvals.every((x) => x.status === "approved")) return { status: "pass", detail: `Rollback (${a.rollback.level.toLowerCase()}) signed off by all approvers.` };
      return { status: "pending", detail: `${a.narrative.rollbackRecommendation.complexity} rollback (${a.narrative.rollbackRecommendation.estimatedTime}). Needs sign-off by the approvers.` };
    },
  },
  {
    key: "breaking-major",
    name: "Breaking changes need a major version",
    description: "Consumers rely on semantic versioning: breaking changes ship only in a major release.",
    category: "Change control",
    defaultMode: "block",
    params: [],
    evaluate: ({ assessment: a, kind }) => {
      if (!a.signals.breakingChanges) return { status: "pass", detail: "No breaking changes." };
      if (kind === "pr") return { status: "pending", detail: `${a.signals.breakingChanges} breaking change(s): release this as a new major version.` };
      return a.signals.semverBump === "major" ? { status: "pass", detail: "Breaking changes shipped in a major version." } : { status: "fail", detail: `${a.signals.breakingChanges} breaking change(s) in a ${a.signals.semverBump} release.` };
    },
  },
  {
    key: "peer-review",
    name: "Every change peer-reviewed",
    description: "All commits reach the default branch through a reviewed pull request.",
    category: "Change control",
    defaultMode: "warn",
    params: [{ key: "maxUnlinked", label: "Commits allowed without a PR", default: 0, min: 0, max: 100, unit: "%" }],
    evaluate: ({ assessment: a }, p) => {
      const r = a.signals.unlinkedCommitRatio;
      return r * 100 > p.maxUnlinked ? { status: "fail", detail: `${pct(r)} of commits reached the branch without a PR.` } : { status: "pass", detail: control(a, "peer_review")?.detail ?? "All commits trace to PRs." };
    },
  },
  {
    key: "documented",
    name: "Changes documented",
    description: "Pull requests have descriptions and releases have notes, so reviewers and auditors know what changed.",
    category: "Change control",
    defaultMode: "warn",
    params: [{ key: "maxUndocumented", label: "PRs allowed without a description", default: 50, min: 0, max: 100, unit: "%" }],
    evaluate: ({ assessment: a }, p) => {
      const r = a.signals.undocumentedPullRatio;
      return r * 100 > p.maxUndocumented ? { status: "fail", detail: `${pct(r)} of PRs have no description.` } : { status: "pass", detail: control(a, "documentation")?.detail ?? "Changes are documented." };
    },
  },
  {
    key: "work-items-linked",
    name: "Changes linked to work items",
    description: "Pull requests reference the story, task or bug they deliver (a Jira key like PAY-123 or Azure Boards AB#123), so every change traces back to an approved requirement.",
    category: "Change control",
    defaultMode: "off",
    params: [{ key: "minLinked", label: "PRs that must reference a work item", default: 80, min: 0, max: 100, unit: "%" }],
    evaluate: ({ traceability: t }, p) => {
      if (!t || t.total === 0) return { status: "na", detail: "No pull requests to check." };
      const r = t.linked / t.total;
      return r * 100 >= p.minLinked ? { status: "pass", detail: `${t.linked} of ${t.total} pull request${t.total === 1 ? " references" : "s reference"} a work item.` } : { status: "fail", detail: `${t.total - t.linked} of ${t.total} pull request${t.total === 1 ? " references" : "s reference"} no work item (needs ${p.minLinked}%).` };
    },
  },
  {
    key: "pipeline-passed",
    name: "Pipeline passed before release",
    description: "The latest CI/CD run of every pipeline that built, tested or deployed the change (GitHub Actions, AWS CodePipeline / CodeBuild / CodeDeploy, Azure Pipelines, Jenkins, GitLab CI) succeeded.",
    category: "Change control",
    defaultMode: "off",
    params: [{ key: "requireRun", label: "Require at least one pipeline run (1 = yes)", default: 1, min: 0, max: 1 }],
    evaluate: ({ pipelines: x }, p) => {
      if (!x) return { status: "na", detail: "Pipeline runs aren't tracked here." };
      if (x.runs === 0) return p.requireRun ? { status: "fail", detail: "No pipeline run found for the change's commits." } : { status: "na", detail: "No pipeline run found for the change's commits." };
      if (x.failed) return { status: "fail", detail: `${x.failed} of ${x.runs} pipeline${x.runs === 1 ? "" : "s"} failed on the latest run.` };
      if (x.running) return { status: "pending", detail: `${x.running} pipeline${x.running === 1 ? " is" : "s are"} still running.` };
      if (x.passed < x.runs) return { status: "fail", detail: `${x.runs - x.passed} of ${x.runs} pipeline${x.runs === 1 ? " was" : "s were"} cancelled or didn't finish.` };
      return { status: "pass", detail: `All ${x.runs} pipeline${x.runs === 1 ? "" : "s"} passed.` };
    },
  },
  {
    key: "tests-passed",
    name: "Tests passed in CI",
    description: "The latest test results uploaded from CI for the change (JUnit) have no failures, and line coverage is at least the minimum you set.",
    category: "Change control",
    defaultMode: "off",
    params: [
      { key: "minCoverage", label: "Minimum line coverage, % (0 = no minimum)", default: 0, min: 0, max: 100 },
      { key: "requireResults", label: "Require uploaded test results (1 = yes)", default: 1, min: 0, max: 1 },
    ],
    evaluate: ({ assessment: a }, p) => {
      const t = a.signals.testResults;
      if (t === undefined) return { status: "na", detail: "This assessment predates test results. It updates on the next sync." };
      if (!t || t.tests === 0) {
        const detail = t ? `Coverage was uploaded (${t.lineCoverage ?? "n/a"}%) but no test results.` : "No test results were uploaded from CI for the change's commits.";
        return p.requireResults ? { status: "fail", detail } : { status: "na", detail };
      }
      if (t.failed) return { status: "fail", detail: `${t.failed} of ${t.tests} test${t.tests === 1 ? "" : "s"} failed.` };
      if (p.minCoverage > 0) {
        if (t.lineCoverage === null) return { status: "fail", detail: `All ${t.tests} tests passed, but no coverage was uploaded (minimum ${p.minCoverage}%).` };
        if (t.lineCoverage < p.minCoverage) return { status: "fail", detail: `All ${t.tests} tests passed, but line coverage is ${t.lineCoverage}% (minimum ${p.minCoverage}%).` };
      }
      return { status: "pass", detail: `All ${t.tests} test${t.tests === 1 ? "" : "s"} passed${t.lineCoverage !== null ? `, line coverage ${t.lineCoverage}%` : ""}.` };
    },
  },
  {
    key: "deploy-window",
    name: "Released inside the change window",
    description: "Production releases happen on working days inside agreed hours (UTC), when the owning team is available.",
    category: "Operational",
    defaultMode: "warn",
    params: [
      { key: "startHour", label: "Window opens (UTC hour)", default: 6, min: 0, max: 23 },
      { key: "endHour", label: "Window closes (UTC hour)", default: 16, min: 1, max: 24 },
    ],
    evaluate: ({ assessment: a, kind }, p) => {
      if (kind === "pr") return { status: "na", detail: `Checked when released (window ${p.startHour}:00–${p.endHour}:00 UTC, Mon–Fri).` };
      const d = a.signals.publishedWeekday, h = a.signals.publishedHourUtc;
      if (d === 0 || d === 6) return { status: "fail", detail: `Released on a ${d === 0 ? "Sunday" : "Saturday"}.` };
      if (h < p.startHour || h >= p.endHour) return { status: "fail", detail: `Released at ${String(h).padStart(2, "0")}:00 UTC, outside ${p.startHour}:00–${p.endHour}:00.` };
      return { status: "pass", detail: `Released at ${String(h).padStart(2, "0")}:00 UTC on a working day.` };
    },
  },
];

export const POLICY_BY_KEY = new Map(POLICIES.map((p) => [p.key, p]));

/** Plain-English settings for a preset entry, e.g. "maximum risk score 60/100" or "a run is required". */
export function describeParams(key: string, params: Record<string, number> | undefined): string {
  if (!params || !Object.keys(params).length) return "";
  const def = POLICY_BY_KEY.get(key);
  return Object.entries(params)
    .map(([k, v]) => {
      if (k === "requireRun") return v ? "a run is required" : "no run is fine";
      if (k === "requireResults") return v ? "results are required" : "no results is fine";
      if (k === "minCoverage") return v ? `at least ${v}% line coverage` : "no coverage minimum";
      const p = def?.params.find((x) => x.key === k);
      const label = p ? p.label.charAt(0).toLowerCase() + p.label.slice(1) : k;
      return `${label} ${v}${p?.unit ?? ""}`;
    })
    .join(", ");
}

export interface PolicySetting {
  key: string;
  mode: PolicyMode;
  params: Record<string, number>;
}

export const defaultSettings = (): PolicySetting[] =>
  POLICIES.map((p) => ({ key: p.key, mode: p.defaultMode, params: Object.fromEntries(p.params.map((x) => [x.key, x.default])) }));

/** Merge stored overrides onto the defaults, clamping params to their allowed range. */
export function resolveSettings(stored: { key: string; mode: string; params: Record<string, unknown> }[] = []): PolicySetting[] {
  const by = new Map(stored.map((s) => [s.key, s]));
  return POLICIES.map((p) => {
    const s = by.get(p.key);
    const mode = (s && ["block", "warn", "off"].includes(s.mode) ? s.mode : p.defaultMode) as PolicyMode;
    const params = Object.fromEntries(
      p.params.map((x) => {
        const v = Number(s?.params?.[x.key]);
        return [x.key, Number.isFinite(v) ? Math.min(x.max, Math.max(x.min, v)) : x.default];
      }),
    );
    return { key: p.key, mode, params };
  });
}

export interface PolicyResult {
  key: string;
  name: string;
  category: PolicyCategory;
  mode: PolicyMode;
  status: RuleStatus;
  outcome: PolicyOutcome;
  detail: string;
}

export interface GateResult {
  status: GateStatus;
  summary: string;
  results: PolicyResult[];
  blocked: number;
  warnings: number;
  actions: number;
}

export function evaluatePolicies(ctx: PolicyContext, settings: PolicySetting[] = defaultSettings()): GateResult {
  const results: PolicyResult[] = settings.map((s) => {
    const def = POLICY_BY_KEY.get(s.key)!;
    if (s.mode === "off") return { key: def.key, name: def.name, category: def.category, mode: s.mode, status: "na", outcome: "off", detail: "Policy is switched off." };
    const r = def.evaluate(ctx, s.params);
    const outcome: PolicyOutcome = r.status === "pass" ? "pass" : r.status === "na" ? "na" : r.status === "pending" ? "action" : s.mode === "block" ? "blocked" : "warning";
    return { key: def.key, name: def.name, category: def.category, mode: s.mode, status: r.status, outcome, detail: r.detail };
  });
  const blocked = results.filter((r) => r.outcome === "blocked").length;
  const warnings = results.filter((r) => r.outcome === "warning").length;
  const actions = results.filter((r) => r.outcome === "action").length;
  const status: GateStatus = blocked ? "Blocked" : warnings || actions ? "Needs action" : "Compliant";
  const summary =
    status === "Blocked"
      ? `Blocked by ${results.filter((r) => r.outcome === "blocked").map((r) => r.name.toLowerCase()).join(", ")}.`
      : status === "Needs action"
        ? `${actions ? `${actions} action${actions === 1 ? "" : "s"} outstanding` : ""}${actions && warnings ? ", " : ""}${warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : ""}.`
        : "All enabled policies pass.";
  return { status, summary, results, blocked, warnings, actions };
}
