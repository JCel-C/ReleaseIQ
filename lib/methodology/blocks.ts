import type { ConformanceContext, PracticeStatus } from "./types";

/**
 * The building blocks every methodology is made of, built-in or custom. A block is a practice
 * check with parameters: an organisation's "Contoso Delivery Framework" and our built-in Scrum
 * use the same blocks, so they are evaluated by the same engine. Pure and deterministic.
 */

export type ParamType = "number" | "ratio" | "days" | "hours" | "weekdays" | "boolean" | "metric" | "environment" | "role";

export interface ParamSpec {
  key: string;
  label: string;
  type: ParamType;
  default?: unknown;
  min?: number;
  max?: number;
  optional?: boolean;
}

export interface Block {
  id: string;
  label: string;
  description: string;
  params: ParamSpec[];
  /** Default practice name for these parameters. */
  name: (p: Record<string, unknown>) => string;
  why: string;
  check: (c: ConformanceContext, p: Record<string, unknown>) => { status: PracticeStatus; detail: string };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const changes = (c: ConformanceContext) => (c.kind === "pr" ? 1 : c.signals.pullCount);
const num = (p: Record<string, unknown>, k: string, d: number) => (typeof p[k] === "number" ? (p[k] as number) : d);
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const ENVIRONMENTS = ["development", "qa", "uat", "staging", "pre-production", "production"] as const;
const dayList = (d: number[]) => {
  const sorted = [...d].sort((a, b) => a - b);
  const run = sorted.every((x, i) => i === 0 || x === sorted[i - 1] + 1);
  return run && sorted.length > 2 ? `${DAY[sorted[0]]}–${DAY[sorted.at(-1)!]}` : sorted.map((x) => DAY[x]).join(", ");
};

// ------------------------------------------------------------------ metrics for the generic rule

export interface Metric {
  id: string;
  label: string;
  unit: "count" | "ratio" | "days" | "hour";
  value: (c: ConformanceContext) => number | null;
}

/** Everything Release Steward measures about a change, usable in a custom rule. */
export const METRICS: Metric[] = [
  { id: "pull_count", label: "Pull requests in the change", unit: "count", value: (c) => changes(c) },
  { id: "commit_count", label: "Commits", unit: "count", value: (c) => c.signals.commitCount },
  { id: "author_count", label: "Authors", unit: "count", value: (c) => c.signals.authorCount },
  { id: "first_time_authors", label: "First-time authors", unit: "count", value: (c) => c.signals.firstTimeAuthors },
  { id: "days_since_previous", label: "Days since the previous release", unit: "days", value: (c) => (c.kind === "pr" ? null : c.signals.daysSincePrevious) },
  { id: "unreviewed_commit_ratio", label: "Share of commits without a pull request", unit: "ratio", value: (c) => (c.signals.commitCount ? c.signals.unlinkedCommitRatio : null) },
  { id: "undocumented_ratio", label: "Share of pull requests without a description", unit: "ratio", value: (c) => (changes(c) ? c.signals.undocumentedPullRatio : null) },
  { id: "fast_merges", label: "Pull requests merged in a rush", unit: "count", value: (c) => (changes(c) ? c.signals.fastMergedPulls : null) },
  { id: "reverts_and_hotfixes", label: "Reverts and hotfixes", unit: "count", value: (c) => c.signals.reverts + c.signals.hotfixes },
  { id: "breaking_changes", label: "Breaking changes", unit: "count", value: (c) => c.signals.breakingChanges },
  { id: "test_ratio", label: "Share of changes with tests", unit: "ratio", value: (c) => (changes(c) ? Math.min(1, c.signals.testChanges / changes(c)) : null) },
  { id: "tests_failed", label: "Failing tests in CI", unit: "count", value: (c) => (c.signals.testResults ? c.signals.testResults.failed : null) },
  { id: "line_coverage", label: "Line coverage from CI", unit: "ratio", value: (c) => (c.signals.testResults?.lineCoverage != null ? c.signals.testResults.lineCoverage / 100 : null) },
  { id: "flagged_changes", label: "Changes behind a feature flag", unit: "count", value: (c) => c.signals.flaggedChanges },
  { id: "traceability_ratio", label: "Share of pull requests linked to a work item", unit: "ratio", value: (c) => (c.traceability && c.traceability.total ? c.traceability.linked / c.traceability.total : null) },
  { id: "pipeline_pass_ratio", label: "Share of pipelines passing", unit: "ratio", value: (c) => (c.pipelines && c.pipelines.runs ? c.pipelines.passed / c.pipelines.runs : null) },
  { id: "published_hour_utc", label: "Hour published (UTC)", unit: "hour", value: (c) => (c.kind === "pr" ? null : c.signals.publishedHourUtc) },
];
export const METRIC_BY_ID = new Map(METRICS.map((m) => [m.id, m]));
const fmt = (m: Metric, v: number) => (m.unit === "ratio" ? pct(v) : m.unit === "days" ? `${Math.round(v * 10) / 10} days` : m.unit === "hour" ? `${String(v).padStart(2, "0")}:00 UTC` : String(v));

// ------------------------------------------------------------------ blocks

export const BLOCKS: Block[] = [
  {
    id: "tests",
    label: "Tests with changes",
    description: "Changes come with tests. Strict: every change, not just some.",
    params: [{ key: "strict", label: "Every change must include tests", type: "boolean", default: false }],
    name: (p) => (p.strict ? "Tests written with every change" : "Tests included"),
    why: "Changes should come with tests; test-first teams expect them with every change.",
    check: (c, p) => {
      const n = changes(c);
      const t = c.signals.testChanges;
      if (n === 0 && c.signals.commitCount === 0) return { status: "na", detail: "No changes attributed." };
      if (t === 0) return { status: "missed", detail: "No test changes found." };
      if (!p.strict || t >= n) return { status: "met", detail: `${s(t, "change")} with tests.` };
      return { status: "partial", detail: `${t} of ${s(n, "change")} include tests.` };
    },
  },
  {
    id: "small-batch",
    label: "Small batches",
    description: "A limit on pull requests per release (and commits per pull request).",
    params: [{ key: "max", label: "Most pull requests per release", type: "number", default: 10, min: 1, max: 500 }],
    name: (p) => `Small batches (up to ${num(p, "max", 10)} changes per release)`,
    why: "Small releases are easier to review, test and roll back.",
    check: (c, p) => {
      const max = num(p, "max", 10);
      if (c.kind === "pr") {
        const k = c.signals.commitCount;
        return k <= 10 ? { status: "met", detail: `${s(k, "commit")}.` } : k <= 25 ? { status: "partial", detail: `${k} commits: consider splitting.` } : { status: "missed", detail: `${k} commits in one PR.` };
      }
      const n = c.signals.pullCount;
      if (n === 0) return { status: "na", detail: "No pull requests attributed." };
      return n <= max ? { status: "met", detail: `${s(n, "pull request")}.` } : n <= max * 2 ? { status: "partial", detail: `${n} pull requests, above ${max}.` } : { status: "missed", detail: `${n} pull requests, more than twice the target of ${max}.` };
    },
  },
  {
    id: "cadence",
    label: "Release cadence",
    description: "Releases at least every N days.",
    params: [{ key: "days", label: "Release at least every (days)", type: "days", default: 14, min: 1, max: 365 }],
    name: (p) => {
      const d = num(p, "days", 14);
      return `Releases at least every ${d === 7 ? "week" : d === 14 ? "two weeks" : `${d} days`}`;
    },
    why: "A steady cadence keeps batches small and feedback fast.",
    check: (c, p) => {
      const maxDays = num(p, "days", 14);
      const d = c.signals.daysSincePrevious;
      if (c.kind === "pr" || d === null) return { status: "na", detail: c.kind === "pr" ? "Applies to releases." : "First release: no previous one to compare." };
      const days = Math.round(d * 10) / 10;
      return d <= maxDays ? { status: "met", detail: `${days} days since the previous release.` } : d <= maxDays * 2 ? { status: "partial", detail: `${days} days since the previous release (target ${maxDays}).` } : { status: "missed", detail: `${days} days since the previous release (target ${maxDays}).` };
    },
  },
  {
    id: "peer-review",
    label: "Peer review",
    description: "Every change goes through a reviewed pull request.",
    params: [],
    name: () => "Every change reviewed in a pull request",
    why: "Direct commits skip review.",
    check: (c) => {
      const r = c.signals.unlinkedCommitRatio;
      if (c.signals.commitCount === 0) return { status: "na", detail: "No commits attributed." };
      return r === 0 ? { status: "met", detail: "All commits came through pull requests." } : r <= 0.2 ? { status: "partial", detail: `${pct(r)} of commits skipped a pull request.` } : { status: "missed", detail: `${pct(r)} of commits skipped a pull request.` };
    },
  },
  {
    id: "documented",
    label: "Changes described",
    description: "Pull requests have a description (or acceptance criteria).",
    params: [{ key: "maxUndocumented", label: "Most pull requests without a description", type: "ratio", default: 0.3, min: 0, max: 1 }],
    name: (p) => (num(p, "maxUndocumented", 0.3) <= 0.1 ? "Every change documented" : "Changes described"),
    why: "Reviewers and auditors need to know what changed and why.",
    check: (c, p) => {
      const maxRatio = num(p, "maxUndocumented", 0.3);
      const r = c.signals.undocumentedPullRatio;
      if (changes(c) === 0) return { status: "na", detail: "No pull requests attributed." };
      return r <= maxRatio ? { status: "met", detail: r === 0 ? "Every pull request has a description." : `${pct(r)} without a description.` } : r <= maxRatio + 0.3 ? { status: "partial", detail: `${pct(r)} of pull requests have no description.` } : { status: "missed", detail: `${pct(r)} of pull requests have no description.` };
    },
  },
  {
    id: "feature-flags",
    label: "Feature flags",
    description: "Risky changes ship behind a feature flag.",
    params: [],
    name: () => "Risky changes behind feature flags",
    why: "Flags decouple deploy from release, so problems are switched off instead of rolled back.",
    check: (c) => {
      const risky = Object.values(c.signals.categories).reduce((a, b) => a + b, 0) > 0 || c.signals.breakingChanges > 0;
      if (c.signals.flaggedChanges > 0) return { status: "met", detail: `${s(c.signals.flaggedChanges, "change")} behind a flag.` };
      if (!risky) return { status: "na", detail: "No risky changes to flag." };
      return changes(c) <= 2 ? { status: "partial", detail: "Small change, but no feature flag." } : { status: "missed", detail: "Risky changes without a feature flag." };
    },
  },
  {
    id: "no-rushed-merges",
    label: "No rushed merges",
    description: "Pull requests aren't merged within minutes of opening.",
    params: [],
    name: () => "No rushed merges",
    why: "Pull requests merged within minutes rarely get a real review.",
    check: (c) => {
      const f = c.signals.fastMergedPulls;
      if (changes(c) === 0) return { status: "na", detail: "No pull requests attributed." };
      return f === 0 ? { status: "met", detail: "No pull requests merged in a rush." } : f === 1 ? { status: "partial", detail: "1 pull request merged very quickly." } : { status: "missed", detail: `${f} pull requests merged very quickly.` };
    },
  },
  {
    id: "change-window",
    label: "Change window",
    description: "Releases happen on agreed days and hours (UTC).",
    params: [
      { key: "days", label: "Days", type: "weekdays", default: [1, 2, 3, 4] },
      { key: "startHour", label: "Opens (UTC hour)", type: "hours", default: 6, min: 0, max: 23 },
      { key: "endHour", label: "Closes (UTC hour)", type: "hours", default: 16, min: 1, max: 24 },
    ],
    name: (p) => `Released in the change window (${dayList((p.days as number[]) ?? [1, 2, 3, 4])}, ${String(num(p, "startHour", 6)).padStart(2, "0")}:00–${String(num(p, "endHour", 16)).padStart(2, "0")}:00 UTC)`,
    why: "Planned windows make sure people are on hand if something goes wrong.",
    check: (c, p) => {
      if (c.kind === "pr") return { status: "na", detail: "Applies to releases." };
      const days = (p.days as number[]) ?? [1, 2, 3, 4];
      const d = c.signals.publishedWeekday;
      const h = c.signals.publishedHourUtc;
      const ok = days.includes(d) && h >= num(p, "startHour", 6) && h < num(p, "endHour", 16);
      const when = `${DAY[d]} ${String(h).padStart(2, "0")}:00 UTC`;
      return ok ? { status: "met", detail: `Published ${when}.` } : (d === 0 || d === 6) && !days.includes(d) ? { status: "missed", detail: `Published at the weekend (${when}).` } : { status: "partial", detail: `Published outside the window (${when}).` };
    },
  },
  {
    id: "semver",
    label: "Semantic versioning",
    description: "Breaking changes ship as a major version.",
    params: [],
    name: () => "Breaking changes ship as a major version",
    why: "Consumers rely on the version number to know what's safe to take.",
    check: (c) => {
      if (c.kind === "pr") return { status: "na", detail: "Applies to releases." };
      if (c.signals.breakingChanges === 0) return { status: "met", detail: "No breaking changes." };
      return c.signals.semverBump === "major" ? { status: "met", detail: "Breaking changes in a major version." } : { status: "missed", detail: `${s(c.signals.breakingChanges, "breaking change")} in a ${c.signals.semverBump} version.` };
    },
  },
  {
    id: "stability",
    label: "Stability",
    description: "No reverts or hotfixes in the release.",
    params: [],
    name: () => "Stable: no reverts or hotfixes",
    why: "Reverts and hotfixes in a release mean problems escaped earlier stages.",
    check: (c) => {
      const n = c.signals.reverts + c.signals.hotfixes;
      return n === 0 ? { status: "met", detail: "No reverts or hotfixes." } : n === 1 ? { status: "partial", detail: "1 revert or hotfix." } : { status: "missed", detail: `${n} reverts or hotfixes.` };
    },
  },
  {
    id: "approvals",
    label: "Formal sign-off",
    description: "All required approvals given before release.",
    params: [],
    name: () => "Formal sign-off before release",
    why: "Each phase gate needs the responsible roles to sign off.",
    check: (c) => (c.approvalsComplete == null ? { status: "na", detail: "No approval data." } : c.approvalsComplete ? { status: "met", detail: "All required approvals given." } : { status: "missed", detail: "Required approvals still outstanding." }),
  },
  {
    id: "traced",
    label: "Traceability",
    description: "Pull requests reference a Jira or Azure Boards work item.",
    params: [{ key: "min", label: "Share of pull requests linked to a work item", type: "ratio", default: 0.8, min: 0, max: 1 }],
    name: (p) => (num(p, "min", 0.8) >= 1 ? "Every change traced to a work item" : "Work traced to stories"),
    why: "Each pull request names the story, task or bug it delivers, so scope and approvals can be traced.",
    check: (c, p) => {
      const min = num(p, "min", 0.8);
      const t = c.traceability;
      if (!t || t.total === 0) return { status: "na", detail: "No pull requests to check." };
      const r = t.linked / t.total;
      const what = `${t.linked} of ${t.total} pull request${t.total === 1 ? " references" : "s reference"} a work item.`;
      return r >= min ? { status: "met", detail: what } : r >= min / 2 ? { status: "partial", detail: what } : { status: "missed", detail: `Only ${what}` };
    },
  },
  {
    id: "pipeline",
    label: "Pipeline passed",
    description: "The latest run of every CI/CD pipeline for the change passed.",
    params: [],
    name: () => "Automated pipeline passed",
    why: "Every change goes through an automated build, test and deploy pipeline, and ships only when it's green.",
    check: (c) => {
      const x = c.pipelines;
      if (!x) return { status: "na", detail: "Pipeline runs aren't tracked here." };
      if (x.runs === 0) return { status: "missed", detail: "No pipeline run found for this change." };
      if (x.failed) return { status: "missed", detail: `${x.failed} of ${x.runs} pipeline${x.runs === 1 ? "" : "s"} failed.` };
      if (x.running || x.passed < x.runs) return { status: "partial", detail: `${x.passed} of ${x.runs} pipeline${x.runs === 1 ? "" : "s"} passed${x.running ? `, ${x.running} still running` : ""}.` };
      return { status: "met", detail: `All ${x.runs} pipeline${x.runs === 1 ? "" : "s"} passed.` };
    },
  },
  {
    id: "environment",
    label: "Environment reached",
    description: "The change was deployed to an environment (e.g. UAT) before release.",
    params: [{ key: "environment", label: "Environment", type: "environment", default: "staging" }],
    name: (p) => `Deployed to ${String(p.environment ?? "staging")} first`,
    why: "Changes are proven in a lower environment before they reach customers.",
    check: (c, p) => {
      const env = String(p.environment ?? "staging");
      if (!c.deployedTo) return { status: "na", detail: "Deployments aren't tracked here." };
      const want = ENVIRONMENTS.indexOf(env as (typeof ENVIRONMENTS)[number]);
      const reached = c.deployedTo.some((e) => e === env || (want >= 0 && ENVIRONMENTS.indexOf(e as (typeof ENVIRONMENTS)[number]) > want));
      return reached ? { status: "met", detail: `Reached ${env}.` } : { status: "missed", detail: c.deployedTo.length ? `Reached ${c.deployedTo.join(", ")}, not ${env}.` : `Not deployed to ${env} yet.` };
    },
  },
  {
    id: "role-approved",
    label: "Role signed off",
    description: "A specific role approved this change.",
    params: [{ key: "role", label: "Role", type: "role", default: "Change Advisory Board" }],
    name: (p) => `${String(p.role ?? "Change Advisory Board")} signed off`,
    why: "This role is accountable for changes like this one.",
    check: (c, p) => {
      const role = String(p.role ?? "");
      if (!c.approvals) return { status: "na", detail: "No approval data." };
      const a = c.approvals.find((x) => x.role === role);
      if (!a) return { status: "missed", detail: `No ${role} approval requested.` };
      return a.status === "approved" ? { status: "met", detail: `Approved by ${role}.` } : a.status === "rejected" ? { status: "missed", detail: `Rejected by ${role}.` } : { status: "partial", detail: `Waiting for ${role}.` };
    },
  },
  {
    id: "rule",
    label: "Custom rule",
    description: "Any measured signal against your own limits (e.g. at most 3 first-time authors).",
    params: [
      { key: "metric", label: "Measure", type: "metric", default: "pull_count" },
      { key: "max", label: "At most", type: "number", optional: true },
      { key: "min", label: "At least", type: "number", optional: true },
      { key: "tolerance", label: "Partly met within", type: "number", optional: true, min: 0 },
    ],
    name: (p) => {
      const m = METRIC_BY_ID.get(String(p.metric));
      const label = m?.label ?? String(p.metric);
      const bound = typeof p.max === "number" ? `at most ${m ? fmt(m, p.max) : p.max}` : typeof p.min === "number" ? `at least ${m ? fmt(m, p.min) : p.min}` : "";
      return `${label}: ${bound}`;
    },
    why: "Your organisation's own rule.",
    check: (c, p) => {
      const m = METRIC_BY_ID.get(String(p.metric));
      if (!m) return { status: "na", detail: "Unknown measure." };
      const v = m.value(c);
      if (v === null) return { status: "na", detail: "Not measured for this change." };
      const tol = num(p, "tolerance", 0);
      const shown = fmt(m, v);
      if (typeof p.max === "number") return v <= p.max ? { status: "met", detail: `${m.label}: ${shown}.` } : v <= p.max + tol ? { status: "partial", detail: `${m.label}: ${shown} (limit ${fmt(m, p.max)}).` } : { status: "missed", detail: `${m.label}: ${shown} (limit ${fmt(m, p.max)}).` };
      if (typeof p.min === "number") return v >= p.min ? { status: "met", detail: `${m.label}: ${shown}.` } : v >= p.min - tol ? { status: "partial", detail: `${m.label}: ${shown} (needs ${fmt(m, p.min)}).` } : { status: "missed", detail: `${m.label}: ${shown} (needs ${fmt(m, p.min)}).` };
      return { status: "na", detail: "No limit set." };
    },
  },
];

export const BLOCK_BY_ID = new Map(BLOCKS.map((b) => [b.id, b]));
