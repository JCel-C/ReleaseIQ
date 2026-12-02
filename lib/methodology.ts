import type { SignalSnapshot } from "./engine/types";
import type { PolicyMode } from "./governance/policies";

/**
 * Delivery methodologies (SDLCs) and how well a change follows one.
 *
 * Pure and deterministic, like the engine: a methodology is a set of practice checks over the
 * signals the engine already records for every release and pull request, plus a policy preset.
 * Conformance is reported next to the risk score and never changes it, so scores stay comparable
 * across teams that work differently.
 */

export type PracticeStatus = "met" | "partial" | "missed" | "na";

export interface ConformanceContext {
  kind: "release" | "pr";
  signals: SignalSnapshot;
  /** All required approvals given for this assessment; null when unknown. */
  approvalsComplete?: boolean | null;
  /** Pull requests referencing a Jira / Azure Boards work item; undefined when unknown. */
  traceability?: { linked: number; total: number } | null;
  /** Latest CI/CD run per pipeline for the change (lib/pipelines); undefined when unknown. */
  pipelines?: { runs: number; passed: number; failed: number; running: number } | null;
}

export interface PracticeResult {
  id: string;
  name: string;
  status: PracticeStatus;
  detail: string;
}

interface Practice {
  id: string;
  name: string;
  why: string;
  check: (c: ConformanceContext) => { status: PracticeStatus; detail: string };
}

export interface PresetEntry {
  key: string; // policy key, lib/governance/policies.ts
  mode: PolicyMode;
  params?: Record<string, number>;
}

export interface Methodology {
  id: string;
  name: string;
  short: string;
  summary: string;
  practices: Practice[];
  preset: PresetEntry[];
}

export interface Conformance {
  methodology: { id: string; name: string };
  score: number | null; // 0-100 over the practices that apply; null if none apply
  level: "Conforms" | "Partly" | "Off track" | "Not enough data";
  results: PracticeResult[];
  summary: string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const changes = (c: ConformanceContext) => (c.kind === "pr" ? 1 : c.signals.pullCount);

// ------------------------------------------------------------------ practices

const tests = (strict: boolean): Practice => ({
  id: strict ? "tests-every-change" : "tests",
  name: strict ? "Tests written with every change" : "Tests included",
  why: strict ? "TDD writes the test first, so every change carries tests." : "Changes should come with tests.",
  check: (c) => {
    const n = changes(c);
    const t = c.signals.testChanges;
    if (n === 0 && c.signals.commitCount === 0) return { status: "na", detail: "No changes attributed." };
    if (t === 0) return { status: "missed", detail: "No test changes found." };
    if (!strict || t >= n) return { status: "met", detail: `${s(t, "change")} with tests.` };
    return { status: "partial", detail: `${t} of ${s(n, "change")} include tests.` };
  },
});

const smallBatch = (max: number): Practice => ({
  id: "small-batch",
  name: `Small batches (up to ${max} changes per release)`,
  why: "Small releases are easier to review, test and roll back.",
  check: (c) => {
    if (c.kind === "pr") {
      const k = c.signals.commitCount;
      return k <= 10 ? { status: "met", detail: `${s(k, "commit")}.` } : k <= 25 ? { status: "partial", detail: `${k} commits: consider splitting.` } : { status: "missed", detail: `${k} commits in one PR.` };
    }
    const n = c.signals.pullCount;
    if (n === 0) return { status: "na", detail: "No pull requests attributed." };
    return n <= max ? { status: "met", detail: `${s(n, "pull request")}.` } : n <= max * 2 ? { status: "partial", detail: `${n} pull requests, above ${max}.` } : { status: "missed", detail: `${n} pull requests, more than twice the target of ${max}.` };
  },
});

const cadence = (maxDays: number, label: string): Practice => ({
  id: "cadence",
  name: `Releases at least every ${label}`,
  why: "A steady cadence keeps batches small and feedback fast.",
  check: (c) => {
    const d = c.signals.daysSincePrevious;
    if (c.kind === "pr" || d === null) return { status: "na", detail: c.kind === "pr" ? "Applies to releases." : "First release: no previous one to compare." };
    const days = Math.round(d * 10) / 10;
    return d <= maxDays ? { status: "met", detail: `${days} days since the previous release.` } : d <= maxDays * 2 ? { status: "partial", detail: `${days} days since the previous release (target ${maxDays}).` } : { status: "missed", detail: `${days} days since the previous release (target ${maxDays}).` };
  },
});

const peerReview: Practice = {
  id: "peer-review",
  name: "Every change reviewed in a pull request",
  why: "Direct commits skip review.",
  check: (c) => {
    const r = c.signals.unlinkedCommitRatio;
    if (c.signals.commitCount === 0) return { status: "na", detail: "No commits attributed." };
    return r === 0 ? { status: "met", detail: "All commits came through pull requests." } : r <= 0.2 ? { status: "partial", detail: `${pct(r)} of commits skipped a pull request.` } : { status: "missed", detail: `${pct(r)} of commits skipped a pull request.` };
  },
};

const documented = (maxRatio: number, name = "Changes described"): Practice => ({
  id: maxRatio <= 0.1 ? "acceptance-criteria" : "documented",
  name,
  why: maxRatio <= 0.1 ? "Behaviour is agreed up front: every pull request states what it should do." : "Reviewers and auditors need to know what changed and why.",
  check: (c) => {
    const r = c.signals.undocumentedPullRatio;
    if (changes(c) === 0) return { status: "na", detail: "No pull requests attributed." };
    return r <= maxRatio ? { status: "met", detail: r === 0 ? "Every pull request has a description." : `${pct(r)} without a description.` } : r <= maxRatio + 0.3 ? { status: "partial", detail: `${pct(r)} of pull requests have no description.` } : { status: "missed", detail: `${pct(r)} of pull requests have no description.` };
  },
});

const featureFlags: Practice = {
  id: "feature-flags",
  name: "Risky changes behind feature flags",
  why: "Flags decouple deploy from release, so problems are switched off instead of rolled back.",
  check: (c) => {
    const risky = Object.values(c.signals.categories).reduce((a, b) => a + b, 0) > 0 || c.signals.breakingChanges > 0;
    if (c.signals.flaggedChanges > 0) return { status: "met", detail: `${s(c.signals.flaggedChanges, "change")} behind a flag.` };
    if (!risky) return { status: "na", detail: "No risky changes to flag." };
    return changes(c) <= 2 ? { status: "partial", detail: "Small change, but no feature flag." } : { status: "missed", detail: "Risky changes without a feature flag." };
  },
};

const noRushedMerges: Practice = {
  id: "no-rushed-merges",
  name: "No rushed merges",
  why: "Pull requests merged within minutes rarely get a real review.",
  check: (c) => {
    const f = c.signals.fastMergedPulls;
    if (changes(c) === 0) return { status: "na", detail: "No pull requests attributed." };
    return f === 0 ? { status: "met", detail: "No pull requests merged in a rush." } : f === 1 ? { status: "partial", detail: "1 pull request merged very quickly." } : { status: "missed", detail: `${f} pull requests merged very quickly.` };
  },
};

const changeWindow: Practice = {
  id: "change-window",
  name: "Released in the change window (Mon–Thu, 06:00–16:00 UTC)",
  why: "Planned windows make sure people are on hand if something goes wrong.",
  check: (c) => {
    if (c.kind === "pr") return { status: "na", detail: "Applies to releases." };
    const d = c.signals.publishedWeekday;
    const h = c.signals.publishedHourUtc;
    const weekday = d >= 1 && d <= 4;
    const hours = h >= 6 && h < 16;
    const when = `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]} ${String(h).padStart(2, "0")}:00 UTC`;
    return weekday && hours ? { status: "met", detail: `Published ${when}.` } : d === 0 || d === 6 ? { status: "missed", detail: `Published at the weekend (${when}).` } : { status: "partial", detail: `Published outside the window (${when}).` };
  },
};

const semver: Practice = {
  id: "semver",
  name: "Breaking changes ship as a major version",
  why: "Consumers rely on the version number to know what's safe to take.",
  check: (c) => {
    if (c.kind === "pr") return { status: "na", detail: "Applies to releases." };
    if (c.signals.breakingChanges === 0) return { status: "met", detail: "No breaking changes." };
    return c.signals.semverBump === "major" ? { status: "met", detail: "Breaking changes in a major version." } : { status: "missed", detail: `${s(c.signals.breakingChanges, "breaking change")} in a ${c.signals.semverBump} version.` };
  },
};

const stability: Practice = {
  id: "stability",
  name: "Stable: no reverts or hotfixes",
  why: "Reverts and hotfixes in a release mean problems escaped earlier stages.",
  check: (c) => {
    const n = c.signals.reverts + c.signals.hotfixes;
    return n === 0 ? { status: "met", detail: "No reverts or hotfixes." } : n === 1 ? { status: "partial", detail: "1 revert or hotfix." } : { status: "missed", detail: `${n} reverts or hotfixes.` };
  },
};

const approvals: Practice = {
  id: "approvals",
  name: "Formal sign-off before release",
  why: "Each phase gate needs the responsible roles to sign off.",
  check: (c) => (c.approvalsComplete == null ? { status: "na", detail: "No approval data." } : c.approvalsComplete ? { status: "met", detail: "All required approvals given." } : { status: "missed", detail: "Required approvals still outstanding." }),
};

const traced = (min: number): Practice => ({
  id: "traced",
  name: min >= 1 ? "Every change traced to a work item" : "Work traced to stories",
  why: "Each pull request names the story, task or bug it delivers, so scope and approvals can be traced.",
  check: (c) => {
    const t = c.traceability;
    if (!t || t.total === 0) return { status: "na", detail: "No pull requests to check." };
    const r = t.linked / t.total;
    const what = `${t.linked} of ${t.total} pull request${t.total === 1 ? " references" : "s reference"} a work item.`;
    return r >= min ? { status: "met", detail: what } : r >= min / 2 ? { status: "partial", detail: what } : { status: "missed", detail: `Only ${what}` };
  },
});

const pipelineGreen: Practice = {
  id: "pipeline",
  name: "Automated pipeline passed",
  why: "Every change goes through an automated build, test and deploy pipeline, and ships only when it's green.",
  check: (c) => {
    const x = c.pipelines;
    if (!x) return { status: "na", detail: "Pipeline runs aren't tracked here." };
    if (x.runs === 0) return { status: "missed", detail: "No pipeline run found for this change." };
    if (x.failed) return { status: "missed", detail: `${x.failed} of ${x.runs} pipeline${x.runs === 1 ? "" : "s"} failed.` };
    if (x.running || x.passed < x.runs) return { status: "partial", detail: `${x.passed} of ${x.runs} pipeline${x.runs === 1 ? "" : "s"} passed${x.running ? `, ${x.running} still running` : ""}.` };
    return { status: "met", detail: `All ${x.runs} pipeline${x.runs === 1 ? "" : "s"} passed.` };
  },
};

// ------------------------------------------------------------------ methodologies

export const METHODOLOGIES: Methodology[] = [
  {
    id: "scrum",
    name: "Agile (Scrum)",
    short: "Scrum",
    summary: "Fixed-length sprints of about two weeks, each ending in a potentially shippable increment.",
    practices: [cadence(14, "two weeks (a sprint)"), smallBatch(15), peerReview, documented(0.3), traced(0.8), tests(false), stability],
    preset: [
      { key: "work-items-linked", mode: "warn", params: { minLinked: 80 } },
      { key: "approvals-complete", mode: "block" },
      { key: "peer-review", mode: "warn", params: { maxUnlinked: 10 } },
      { key: "documented", mode: "warn", params: { maxUndocumented: 30 } },
      { key: "pipeline-passed", mode: "warn", params: { requireRun: 0 } },
      { key: "deploy-window", mode: "warn" },
    ],
  },
  {
    id: "kanban",
    name: "Kanban",
    short: "Kanban",
    summary: "Continuous flow: work is pulled when there is capacity and released as soon as it's done.",
    practices: [cadence(7, "week"), smallBatch(5), peerReview, stability],
    preset: [
      { key: "max-risk", mode: "block", params: { max: 70 } },
      { key: "peer-review", mode: "warn", params: { maxUnlinked: 10 } },
      { key: "deploy-window", mode: "off" },
    ],
  },
  {
    id: "tdd",
    name: "Test-driven development (TDD)",
    short: "TDD",
    summary: "Tests are written before the code, so every change arrives with tests that prove it.",
    practices: [tests(true), pipelineGreen, peerReview, smallBatch(10), stability],
    preset: [
      { key: "peer-review", mode: "block", params: { maxUnlinked: 0 } },
      { key: "min-confidence", mode: "warn", params: { min: 50 } },
      { key: "pipeline-passed", mode: "block", params: { requireRun: 1 } },
    ],
  },
  {
    id: "bdd",
    name: "Behaviour-driven development (BDD)",
    short: "BDD",
    summary: "Behaviour is agreed as examples and acceptance criteria before building, then automated as tests.",
    practices: [documented(0.1, "Acceptance criteria in every pull request"), traced(1), tests(true), peerReview],
    preset: [
      { key: "work-items-linked", mode: "warn", params: { minLinked: 100 } },
      { key: "documented", mode: "block", params: { maxUndocumented: 10 } },
      { key: "peer-review", mode: "warn", params: { maxUnlinked: 0 } },
    ],
  },
  {
    id: "devops",
    name: "DevOps / continuous delivery",
    short: "DevOps",
    summary: "Small changes flow to production many times a week through an automated pipeline, with fast recovery.",
    practices: [cadence(7, "week"), smallBatch(5), pipelineGreen, featureFlags, tests(false), stability],
    preset: [
      { key: "max-risk", mode: "block", params: { max: 60 } },
      { key: "approvals-complete", mode: "warn" },
      { key: "rollback-plan", mode: "warn" },
      { key: "pipeline-passed", mode: "block", params: { requireRun: 1 } },
      { key: "deploy-window", mode: "off" },
    ],
  },
  {
    id: "trunk",
    name: "Trunk-based development",
    short: "Trunk-based",
    summary: "Everyone integrates into one main branch at least daily, with short-lived branches and feature flags.",
    practices: [cadence(3, "three days"), smallBatch(3), pipelineGreen, featureFlags, peerReview, tests(false)],
    preset: [
      { key: "peer-review", mode: "block", params: { maxUnlinked: 0 } },
      { key: "max-risk", mode: "block", params: { max: 60 } },
      { key: "pipeline-passed", mode: "block", params: { requireRun: 1 } },
      { key: "deploy-window", mode: "off" },
    ],
  },
  {
    id: "waterfall",
    name: "Waterfall / V-model",
    short: "Waterfall",
    summary: "Sequential phases with formal sign-off at each gate, planned release windows and full documentation.",
    practices: [approvals, changeWindow, documented(0.1, "Every change documented"), traced(1), semver, noRushedMerges, tests(false)],
    preset: [
      { key: "work-items-linked", mode: "block", params: { minLinked: 100 } },
      { key: "approvals-complete", mode: "block" },
      { key: "rollback-plan", mode: "block" },
      { key: "deploy-window", mode: "block", params: { startHour: 6, endHour: 16 } },
      { key: "documented", mode: "block", params: { maxUndocumented: 10 } },
      { key: "breaking-major", mode: "block" },
      { key: "engine-recommendation", mode: "block" },
      { key: "pipeline-passed", mode: "block", params: { requireRun: 0 } },
    ],
  },
  {
    id: "safe",
    name: "SAFe (Scaled Agile)",
    short: "SAFe",
    summary: "Agile teams aligned on a shared release train, with program-level planning and governance.",
    practices: [cadence(14, "two weeks (a release train iteration)"), smallBatch(20), approvals, documented(0.3), traced(0.9), stability],
    preset: [
      { key: "work-items-linked", mode: "block", params: { minLinked: 90 } },
      { key: "approvals-complete", mode: "block" },
      { key: "documented", mode: "warn", params: { maxUndocumented: 30 } },
      { key: "deploy-window", mode: "warn" },
    ],
  },
];

export const METHODOLOGY_BY_ID = new Map(METHODOLOGIES.map((m) => [m.id, m]));

/** Accepts ids and common spellings ("Scrum", "agile", "continuous delivery", "V-model"…). */
export function normalizeMethodology(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase().replace(/[\s_/()-]+/g, " ").trim();
  const aliases: Record<string, string> = {
    scrum: "scrum", agile: "scrum", "agile scrum": "scrum",
    kanban: "kanban",
    tdd: "tdd", "test driven development": "tdd", "test driven": "tdd",
    bdd: "bdd", "behaviour driven development": "bdd", "behavior driven development": "bdd",
    devops: "devops", "continuous delivery": "devops", cd: "devops", "ci cd": "devops", "devops continuous delivery": "devops",
    trunk: "trunk", "trunk based": "trunk", "trunk based development": "trunk",
    waterfall: "waterfall", "v model": "waterfall", "waterfall v model": "waterfall",
    safe: "safe", "scaled agile": "safe", "safe scaled agile": "safe",
  };
  return aliases[v] ?? (METHODOLOGY_BY_ID.has(v) ? v : null);
}

/** How well one change follows a methodology. */
export function evaluateConformance(methodologyId: string, c: ConformanceContext): Conformance | null {
  const m = METHODOLOGY_BY_ID.get(methodologyId);
  if (!m) return null;
  const results = m.practices.map((p) => ({ id: p.id, name: p.name, ...p.check(c) }));
  const applicable = results.filter((r) => r.status !== "na");
  const score = applicable.length ? Math.round((applicable.reduce((a, r) => a + (r.status === "met" ? 1 : r.status === "partial" ? 0.5 : 0), 0) / applicable.length) * 100) : null;
  const level = score === null ? "Not enough data" : score >= 80 ? "Conforms" : score >= 50 ? "Partly" : "Off track";
  const missed = applicable.filter((r) => r.status === "missed").map((r) => r.name.toLowerCase());
  const summary =
    score === null
      ? `Not enough data yet to check ${m.short} practices.`
      : missed.length
        ? `${score}% conformance with ${m.short}. Missed: ${missed.join("; ")}.`
        : `${score}% conformance with ${m.short}.`;
  return { methodology: { id: m.id, name: m.name }, score, level, results, summary };
}
