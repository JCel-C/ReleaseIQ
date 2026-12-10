import type { Scores } from "./scoring";
import { testTotals, type Signals } from "./signals";
import { CATEGORIES, categoryById } from "./taxonomy";
import { ENGINE_VERSION, type Evidence, type Explanation, type ReleaseContext } from "./types";

/**
 * Risk Explanation v2: deterministic narrative layer.
 *
 * Built only from the engine's scores, explanations and evidence. No free text is invented,
 * so the same inputs always give the same wording. The audience is the CTO, Release Manager,
 * Auditor and Compliance Officer.
 */

export const NARRATIVE_VERSION = "2.0.0";

export type ControlStatus = "Satisfied" | "Exception" | "Not evidenced" | "Action required";

export interface RiskContributor {
  rank: number;
  ruleKey: string;
  factor: string;
  points: number;
  sharePct: number; // share of all positive risk points
  why: string;
  evidence: Evidence[];
}

export interface MitigatingFactor {
  ruleKey: string;
  factor: string;
  points: number; // negative = reduces risk
  why: string;
  evidence: Evidence[];
}

export interface ControlObservation {
  id: string;
  control: string;
  status: ControlStatus;
  detail: string;
  evidence: Evidence[];
}

export interface RiskNarrative {
  version: string;
  executiveSummary: { headline: string; decision: string; body: string; bottomLine: string };
  technicalSummary: { body: string; facts: { label: string; value: string }[] };
  businessImpact: { level: string; body: string; affectedAreas: { area: string; consequence: string }[]; controlAreas: string[] };
  riskContributors: RiskContributor[];
  mitigatingFactors: { present: MitigatingFactor[]; gaps: string[] };
  deploymentStrategy: {
    approach: "Standard" | "Canary" | "Phased canary" | "Hold";
    window: string;
    approvals: { role: string; reason: string }[];
    preDeployment: string[];
    rolloutSteps: string[];
    monitoring: string[];
    goNoGo: string[];
  };
  rollbackRecommendation: {
    complexity: string;
    estimatedTime: string;
    triggers: string[];
    steps: string[];
    prerequisites: string[];
    pointOfNoReturn: string | null;
  };
  auditNarrative: { paragraphs: string[]; controls: ControlObservation[]; reproducibility: string };
  audiences: { cto: string[]; releaseManager: string[]; auditor: string[]; complianceOfficer: string[] };
}

const plural = (n: number, w: string, p = `${w}s`) => `${n} ${n === 1 ? w : p}`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const refs = (ev: Evidence[], max = 5) => ev.slice(0, max).map((e) => e.ref).join(", ") + (ev.length > max ? ` (+${ev.length - max} more)` : "");
const fmtUtc = (iso: string) => iso.replace("T", " ").replace(/(\.\d+)?Z$/, " UTC");
const has = (s: Signals, id: string) => (s.categoryHits[id]?.length ?? 0) > 0;

/** Business consequence per category (plain language, no regulatory claims). */
const CONSEQUENCE: Record<string, string> = {
  payments: "Incorrect amounts, duplicate or failed payments, and reconciliation breaks with direct financial loss.",
  auth: "Customers locked out, or access wider than intended.",
  security: "Exposure of customer data or reintroduced vulnerabilities.",
  migration: "Data inconsistency, or downtime while schemas change.",
  data: "Corrupted or duplicated records that redeploying won't fix.",
  api: "Partner and mobile integrations breaking without warning.",
  customer: "Visible defects in customer journeys.",
  infra: "Platform-wide degradation affecting several services at once.",
  config: "Behaviour differences between environments.",
  performance: "Slow responses or timeouts under peak load.",
  dependency: "Behaviour changes inherited from third-party code.",
  shared: "Defects surfacing across many features at once.",
};

/** Control areas a compliance reviewer would map these changes to (indicative, not legal advice). */
const CONTROL_AREAS: Record<string, string> = {
  payments: "Financial reporting & payment integrity (e.g. SOX ITGC, PCI DSS change control)",
  auth: "Logical access management (e.g. ISO 27001 A.5.15–5.18, SOC 2 CC6)",
  security: "Vulnerability & secure development management (e.g. ISO 27001 A.8.8, A.8.25)",
  migration: "Data integrity & backup/restore (e.g. ISO 27001 A.8.13)",
  data: "Data integrity & processing accuracy",
  infra: "Infrastructure change & configuration management (e.g. ISO 27001 A.8.9, A.8.32)",
  config: "Configuration management (e.g. ISO 27001 A.8.9)",
  api: "Third-party / interface change communication",
};

const MONITOR: Record<string, string> = {
  payments: "Payment success rate, settlement totals and reconciliation mismatches",
  auth: "Login success rate, token refresh errors and 401/403 rates",
  security: "WAF/IDS alerts and authentication anomalies",
  migration: "Database lock waits, replication lag and migration duration",
  data: "Job row counts versus expected, duplicate detection and data-quality checks",
  api: "4xx/5xx by endpoint and consumer error reports",
  customer: "Front-end error rate and conversion on affected journeys",
  infra: "Node health, saturation (CPU/memory) and pod restarts",
  config: "Config load errors and feature behaviour versus expectation",
  performance: "p95/p99 latency, queue depth and timeout rate",
  dependency: "Error rate on code paths using the upgraded libraries",
  shared: "Error rate across all services importing the shared modules",
};

const APPROVER: Record<string, { role: string; reason: string }> = {
  auth: { role: "Security", reason: "authentication / access-control changes" },
  security: { role: "Security", reason: "security-sensitive changes" },
  migration: { role: "Database owner / DBA", reason: "schema migrations" },
  data: { role: "Data owner", reason: "data processing changes" },
  payments: { role: "Finance operations", reason: "payment and financial flows" },
  infra: { role: "Platform / SRE", reason: "infrastructure changes" },
  api: { role: "API owner", reason: "interface contract changes" },
};

export function buildNarrative(ctx: ReleaseContext, s: Signals, sc: Scores): RiskNarrative {
  const tag = ctx.release.tagName;
  const repo = ctx.repository.fullName;
  const risk = sc.risk;
  const conf = sc.confidence;
  const dec = sc.recommendation.decision;
  const riskEx = sc.explanations.filter((e) => e.dimension === "risk");
  const hitCats = CATEGORIES.filter((c) => has(s, c.id));
  const commits = ctx.commits.length;
  const pulls = ctx.pulls.length;
  const units = s.units.length;

  // ------------------------------------------------------ Risk contributors
  const positives = riskEx.filter((e) => e.points > 0 && e.key !== "risk.base");
  const posTotal = positives.reduce((t, e) => t + e.points, 0) || 1;
  const riskContributors: RiskContributor[] = positives
    .sort((a, b) => b.points - a.points || a.key.localeCompare(b.key))
    .map((e, i) => ({ rank: i + 1, ruleKey: e.key, factor: e.label, points: e.points, sharePct: Math.round((e.points / posTotal) * 100), why: e.rationale, evidence: e.evidence }));

  // ------------------------------------------------------ Mitigating factors
  const present: MitigatingFactor[] = riskEx
    .filter((e) => e.points < 0 && e.key !== "risk.change.cap")
    .sort((a, b) => a.points - b.points || a.key.localeCompare(b.key))
    .map((e) => ({ ruleKey: e.key, factor: e.label, points: e.points, why: e.rationale, evidence: e.evidence }));
  const gaps: string[] = [];
  if (!s.flagged.length && (has(s, "migration") || has(s, "payments") || has(s, "auth"))) gaps.push("No feature flags detected on high-impact changes. Put new behaviour behind a flag so it can be turned off without a redeploy.");
  if (!s.tests.length && units > 0) gaps.push("No test changes detected in this release. Add or reference automated tests that cover the changed paths.");
  if (has(s, "migration") && !s.categoryHits.migration!.some((e) => /expand|contract|backward|reversible|down/i.test(e.title))) gaps.push("The migrations don't mention an expand/contract or reversible plan. Document the down-migration.");
  if (s.unlinkedCommits.length >= 2) gaps.push(`${plural(s.unlinkedCommits.length, "commit")} reached the default branch without a reviewed PR. Route all changes through pull requests.`);
  if (s.breaking.length) gaps.push("Breaking changes are not versioned. Consider a versioned endpoint or a compatibility shim.");
  if ((ctx.release.body ?? "").trim().length < 40) gaps.push("Release notes are missing. Publish user-facing and operational notes.");

  // ------------------------------------------------------ Approvals & strategy
  const approvals: { role: string; reason: string }[] = [{ role: "Engineering lead", reason: "standard peer approval for every release" }];
  for (const c of hitCats) {
    const a = APPROVER[c.id];
    if (a && !approvals.some((x) => x.role === a.role)) approvals.push(a);
  }
  if (risk.score >= 55 || sc.businessImpact.score >= 50) approvals.push({ role: "Change Advisory Board", reason: `risk ${risk.score}/100, business impact ${sc.businessImpact.level.toLowerCase()}` });

  const approach: RiskNarrative["deploymentStrategy"]["approach"] =
    dec === "Block" || dec === "Delay" ? "Hold" : sc.blastRadius.score >= 50 || risk.score >= 55 ? "Phased canary" : risk.score >= 30 ? "Canary" : "Standard";
  const window =
    dec === "Block"
      ? "Not schedulable until the blocking issues are resolved and the release is re-assessed."
      : risk.score >= 30 || dec === "Delay"
        ? "Tuesday–Thursday, 08:00–14:00 UTC (10:00–16:00 SAST), with the owning team and on-call available. Avoid month-end and other peak-traffic periods."
        : "Any standard deployment window.";
  const rolloutSteps =
    approach === "Hold"
      ? [dec === "Block" ? "Do not deploy. Resolve the blocking issues listed in the conditions." : "Do not deploy in the current window. Reschedule.", "Re-run the assessment (POST /api/repositories/:id/assessments) after changes.", "Proceed only when the recommendation changes to Approve or Approve with conditions."]
      : approach === "Phased canary"
        ? ["Deploy to staging and run smoke and regression suites.", "Production canary at 5% of traffic, bake for 15 minutes.", "Increase to 25%, bake for 30 minutes and compare against the baseline.", "Increase to 100% once the go/no-go criteria hold.", "Keep the previous version warm for fast rollback for 24 hours."]
        : approach === "Canary"
          ? ["Deploy to staging and run smoke tests.", "Production canary at 10%, bake for 15 minutes.", "Promote to 100% if the go/no-go criteria hold."]
          : ["Deploy with the standard pipeline.", "Run post-deploy smoke tests."];
  const monitoring = [...new Set(hitCats.map((c) => MONITOR[c.id]).filter(Boolean))];
  monitoring.push("Overall error rate and SLO burn rate against the pre-deploy baseline");
  const goNoGo = [
    "Error rate within +0.5 percentage points of the baseline",
    "No sustained SLO burn above 2× during any bake period",
    ...(has(s, "payments") ? ["Zero reconciliation mismatches in the canary cohort"] : []),
    ...(has(s, "auth") ? ["Login success rate within 1% of the baseline"] : []),
    ...(has(s, "migration") ? ["Migration finished inside its expected duration with no lock timeouts"] : []),
  ];

  // ------------------------------------------------------ Rollback
  const rb = sc.rollback;
  const estimatedTime = { Low: "Under 10 minutes (redeploy the previous build)", Medium: "10–30 minutes (redeploy plus config/flag restore)", High: "30–120 minutes (redeploy plus tested down-migration or data correction)", "Very high": "Over 2 hours. May need a forward-fix or restore from backup" }[rb.level];
  const steps: string[] = [];
  if (s.flagged.length) steps.push(`Turn off the feature flags introduced in ${refs(s.flagged, 3)}.`);
  steps.push(`Redeploy ${ctx.previous?.tagName ?? "the previous build"} through the standard pipeline.`);
  if (has(s, "config")) steps.push("Restore the previous runtime configuration values.");
  if (has(s, "infra")) steps.push("Revert infrastructure separately by applying the previous Terraform/Helm state.");
  if (has(s, "migration")) steps.push(`Run the tested down-migration for ${refs(s.categoryHits.migration!, 3)}, or apply the forward-fix if the migration can't be reversed.`);
  if (has(s, "data") || s.destructive.length) steps.push("Check data integrity and restore affected tables from the pre-deploy snapshot if needed.");
  steps.push("Confirm recovery against the go/no-go metrics and record the rollback in the change record.");
  const prerequisites = [
    "The previous build artefact is still available in the registry",
    ...(has(s, "migration") || has(s, "data") || s.destructive.length ? ["Database snapshot taken immediately before deployment", "Down-migration rehearsed in staging"] : []),
    ...(s.flagged.length ? ["Flag kill-switch tested in staging"] : []),
  ];
  const pointOfNoReturn = s.destructive.length
    ? `Once the destructive operations in ${refs(s.destructive, 3)} run in production, redeploying the previous version can't restore the data. Recovery then needs the pre-deploy snapshot.`
    : has(s, "migration")
      ? "After the schema migration completes, rolling back the application alone may not be enough. The down-migration has to run too."
      : null;
  const triggers = [
    "Error rate rises more than 1 percentage point above the baseline for 5 minutes",
    "SLO burn rate above 4× during any bake period",
    ...(has(s, "payments") ? ["Any reconciliation mismatch or duplicate payment"] : []),
    ...(has(s, "auth") ? ["Login success rate drops by more than 2%"] : []),
    ...(has(s, "performance") ? ["p99 latency above 1.5× the baseline for 10 minutes"] : []),
  ];

  // ------------------------------------------------------ Controls (audit)
  const controls: ControlObservation[] = [];
  controls.push(
    s.unlinkedCommits.length
      ? { id: "peer_review", control: "Changes reviewed through pull requests", status: "Exception", detail: `${plural(s.unlinkedCommits.length, "commit")} of ${commits} reached the default branch without a merged PR.`, evidence: s.unlinkedCommits }
      : { id: "peer_review", control: "Changes reviewed through pull requests", status: units ? "Satisfied" : "Not evidenced", detail: units ? `All ${plural(commits, "commit")} trace to ${plural(pulls, "merged PR")}.` : "No changes attributed to this release.", evidence: [] },
  );
  controls.push(
    s.fastMerged.length
      ? { id: "review_depth", control: "Adequate review time", status: "Exception", detail: `${plural(s.fastMerged.length, "PR")} merged less than an hour after opening.`, evidence: s.fastMerged }
      : { id: "review_depth", control: "Adequate review time", status: pulls ? "Satisfied" : "Not evidenced", detail: pulls ? "No PRs merged less than an hour after opening." : "No PRs to evaluate.", evidence: [] },
  );
  const notesMissing = (ctx.release.body ?? "").trim().length < 40;
  controls.push(
    s.undocumented.length || notesMissing
      ? { id: "documentation", control: "Change documentation", status: "Exception", detail: [s.undocumented.length ? `${plural(s.undocumented.length, "PR")} without a description` : "", notesMissing ? "release notes missing" : ""].filter(Boolean).join("; ") + ".", evidence: [...s.undocumented, ...(notesMissing ? [{ kind: "release" as const, ref: tag, title: ctx.release.name ?? tag }] : [])] }
      : { id: "documentation", control: "Change documentation", status: "Satisfied", detail: "PRs have descriptions and the release has notes.", evidence: [] },
  );
  const tt = testTotals(ctx.tests);
  controls.push(
    tt && tt.failed > 0
      ? { id: "testing", control: "Testing evidence", status: "Action required", detail: `${plural(tt.failed, "test")} failed in the results uploaded from CI (${plural(tt.tests, "test")} across ${plural(tt.suites, "suite")}).`, evidence: (ctx.tests?.suites ?? []).flatMap((x) => x.failing.slice(0, 4).map((f) => ({ kind: "test" as const, ref: x.suite, title: f.name }))) }
      : tt && tt.tests > 0
        ? { id: "testing", control: "Testing evidence", status: "Satisfied", detail: `${plural(tt.tests, "test")} passed in CI across ${plural(tt.suites, "suite")}${tt.lineCoverage !== null ? `, line coverage ${tt.lineCoverage}%` : ""}${s.tests.length ? `; ${plural(s.tests.length, "change")} add or reference tests` : ""}.`, evidence: s.tests }
        : s.tests.length
          ? { id: "testing", control: "Testing evidence", status: "Satisfied", detail: `${plural(s.tests.length, "change")} add or reference tests.${tt ? ` Coverage uploaded from CI: ${tt.lineCoverage ?? "n/a"}%.` : " No test results were uploaded from CI."}`, evidence: s.tests }
          : { id: "testing", control: "Testing evidence", status: "Not evidenced", detail: tt ? `No test changes found; coverage uploaded from CI is ${tt.lineCoverage ?? "n/a"}%, but no test results.` : "No test changes found and no test results uploaded from CI. Upload JUnit results from your pipeline (see Connectors).", evidence: [] },
  );
  controls.push({ id: "sod", control: "Segregation of duties (author ≠ approver)", status: "Not evidenced", detail: "PR reviewer and approver identities aren't in the imported data, so this can't be verified here. Use the source-control audit log.", evidence: [] });
  controls.push(
    rb.score >= 50
      ? { id: "rollback_plan", control: "Rollback plan", status: "Action required", detail: `Rollback complexity is ${rb.level.toLowerCase()}. A documented, rehearsed rollback (see Rollback Recommendation) is needed before deployment.`, evidence: [] }
      : { id: "rollback_plan", control: "Rollback plan", status: "Satisfied", detail: `Rollback complexity is ${rb.level.toLowerCase()}. Redeploying the previous version is enough.`, evidence: [] },
  );
  if (s.hotfixes.length) controls.push({ id: "emergency_change", control: "Emergency change procedure", status: "Action required", detail: "Hotfix or urgent changes detected. Confirm the emergency change procedure was followed and complete the retrospective approval.", evidence: s.hotfixes });

  const exceptions = controls.filter((c) => c.status === "Exception").length;
  const actions = controls.filter((c) => c.status === "Action required").length;
  const notEvidenced = controls.filter((c) => c.status === "Not evidenced").length;

  // ------------------------------------------------------ Business impact
  const affectedAreas = hitCats.filter((c) => c.business >= 10 && CONSEQUENCE[c.id]).sort((a, b) => b.business - a.business || a.id.localeCompare(b.id)).map((c) => ({ area: c.label, consequence: CONSEQUENCE[c.id] }));
  const controlAreas = [...new Set(hitCats.map((c) => CONTROL_AREAS[c.id]).filter(Boolean))];
  if (affectedAreas.length && controlAreas.length === 0) controlAreas.push("General IT change management");
  const businessBody = affectedAreas.length
    ? `Business impact is ${sc.businessImpact.level.toLowerCase()} (${sc.businessImpact.score}/100). The release touches ${list(affectedAreas.map((a) => a.area.toLowerCase()))}. If it fails, the most likely consequence is: ${affectedAreas[0].consequence.charAt(0).toLowerCase() + affectedAreas[0].consequence.slice(1)}${s.breaking.length ? " Breaking changes also need coordination with downstream consumers." : ""}`
    : `Business impact is ${sc.businessImpact.level.toLowerCase()} (${sc.businessImpact.score}/100). No customer- or revenue-critical areas were detected in the change descriptions.`;

  // ------------------------------------------------------ Technical summary
  const themes = Object.entries(s.categoryHits).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, 4).map(([id, ev]) => `${categoryById[id].label.toLowerCase()} (${ev.length})`);
  const technicalBody = [
    `${tag} contains ${plural(pulls, "merged pull request")} and ${plural(commits, "commit")} from ${plural(s.authors.length, "author")}${s.daysSincePrevious !== null ? `, released ${s.daysSincePrevious} days after ${ctx.previous!.tagName}` : " (first release in the imported history)"}.`,
    themes.length ? `Change areas: ${themes.join(", ")}.` : "No high-risk change areas detected.",
    sc.blastRadius.components.length ? `Components touched: ${sc.blastRadius.components.join(", ")}.` : "",
    s.breaking.length ? `${plural(s.breaking.length, "breaking change")} (${refs(s.breaking, 3)}).` : "",
    s.destructive.length ? `Destructive data operations in ${refs(s.destructive, 3)}.` : "",
    `Technical impact is ${sc.technicalImpact.level.toLowerCase()} (${sc.technicalImpact.score}/100) and the blast radius is ${sc.blastRadius.level.toLowerCase()} (${sc.blastRadius.score}/100).`,
  ]
    .filter(Boolean)
    .join(" ");
  const facts = [
    { label: "Release window", value: `${ctx.window.start ? fmtUtc(ctx.window.start) : "start of history"} → ${fmtUtc(ctx.window.end)}` },
    { label: "Version change", value: `${s.semver.from ?? "—"} → ${s.semver.to} (${s.semver.bump})` },
    { label: "Pull requests / commits / authors", value: `${pulls} / ${commits} / ${s.authors.length}` },
    { label: "Commits without PR", value: `${s.unlinkedCommits.length}` },
    { label: "Breaking / destructive changes", value: `${s.breaking.length} / ${s.destructive.length}` },
    { label: "Feature-flagged / test changes", value: `${s.flagged.length} / ${s.tests.length}` },
    { label: "Published", value: `${fmtUtc(ctx.release.publishedAt)} (${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][s.weekday]})` },
  ];

  // ------------------------------------------------------ Executive summary
  const top3 = riskContributors.slice(0, 3).map((c) => c.factor.toLowerCase());
  const decisionLine =
    dec === "Approve"
      ? "Approve for deployment through the standard process."
      : dec === "Approve with conditions"
        ? `Approve, provided ${plural(sc.recommendation.conditions.length, "condition is", "conditions are")} met before deployment.`
        : dec === "Delay"
          ? "Delay. Don't deploy in the current window. Reschedule and meet the listed conditions."
          : "Block. Don't deploy. The release needs changes and a new assessment.";
  const executiveSummary = {
    headline: `${repo} ${tag}: ${risk.level} risk (${risk.score}/100), ${dec}`,
    decision: dec,
    body: [
      `Release Steward assessed ${tag} of ${repo} as ${risk.level.toLowerCase()} risk (${risk.score}/100) with ${conf.level.toLowerCase()} confidence (${conf.score}/100).`,
      top3.length ? `The main risk drivers are ${list(top3)}.` : "No significant risk drivers were found.",
      affectedAreas.length ? `Business exposure is ${sc.businessImpact.level.toLowerCase()}, centred on ${list(affectedAreas.slice(0, 2).map((a) => a.area.toLowerCase()))}.` : `Business exposure is ${sc.businessImpact.level.toLowerCase()}.`,
      `Rollback complexity is ${rb.level.toLowerCase()} and the blast radius is ${sc.blastRadius.level.toLowerCase()}.`,
    ].join(" "),
    bottomLine: decisionLine,
  };

  // ------------------------------------------------------ Audit narrative
  const firedRules = sc.explanations.filter((e) => e.dimension !== "recommendation").length;
  const recRule = sc.explanations.find((e) => e.dimension === "recommendation");
  const paragraphs = [
    `Scope. This record documents the automated pre-deployment risk assessment of release ${tag} of repository ${repo}, published ${fmtUtc(ctx.release.publishedAt)}. The assessment covers every merged pull request into the default branch (${ctx.repository.defaultBranch}) and every default-branch commit between ${ctx.previous ? `the previous release ${ctx.previous.tagName} (${fmtUtc(ctx.window.start!)})` : "the start of the imported history"} and this release: ${plural(pulls, "pull request")} and ${plural(commits, "commit")}.`,
    `Method. The assessment was produced by the Release Steward Release Intelligence Engine, a deterministic rules engine with no machine-learned or generative scoring. ${plural(firedRules, "rule evaluation")} were recorded across six scoring dimensions. Each rule's contribution, rationale and supporting evidence (pull request numbers and commit identifiers) is recorded in the explanation log. The same inputs always produce the same result.`,
    `Findings. Risk was scored ${risk.score}/100 (${risk.level}) with ${conf.score}/100 confidence (${conf.level}). ${top3.length ? `The largest contributors were ${list(riskContributors.slice(0, 3).map((c) => `${c.factor.toLowerCase()} (+${c.points})`))}.` : ""} Business impact was assessed as ${sc.businessImpact.level.toLowerCase()}, technical impact as ${sc.technicalImpact.level.toLowerCase()}, blast radius as ${sc.blastRadius.level.toLowerCase()} and rollback complexity as ${rb.level.toLowerCase()}.${conf.score < 75 ? ` Confidence was limited by: ${sc.explanations.filter((e) => e.dimension === "confidence" && e.points < 0).map((e) => e.label.toLowerCase()).join("; ")}.` : ""}`,
    `Control observations. ${controls.length} control${controls.length === 1 ? " was" : "s were"} evaluated: ${controls.length - exceptions - actions - notEvidenced} satisfied, ${plural(exceptions, "exception")}, ${actions} requiring action and ${notEvidenced} not evidenced in the imported data. ${controls.filter((c) => c.status === "Exception" || c.status === "Action required").map((c) => `${c.control}: ${c.detail}`).join(" ")}`.trim(),
    `Decision. The engine recommended "${dec}"${recRule ? ` under rule ${recRule.key} (${recRule.rationale.replace(/\.$/, "")})` : ""}.${sc.recommendation.conditions.length ? ` Conditions to meet before deployment: ${sc.recommendation.conditions.map((c, i) => `(${i + 1}) ${c.replace(/\.$/, "")}`).join("; ")}.` : ""} This recommendation supports, and does not replace, the approval decision of the accountable change approvers (${approvals.map((a) => a.role).join(", ")}).`,
  ];

  // ------------------------------------------------------ Audience views
  const audiences = {
    cto: [
      executiveSummary.headline,
      executiveSummary.bottomLine,
      affectedAreas[0] ? `Main business exposure: ${affectedAreas[0].area.toLowerCase()}. ${affectedAreas[0].consequence}` : "No revenue- or customer-critical exposure detected.",
      `Rollback: ${rb.level.toLowerCase()} complexity, ${estimatedTime.split(" (")[0].toLowerCase()}.`,
    ],
    releaseManager: [
      `Decision: ${dec}. Approach: ${approach}. Window: ${window}`,
      `Approvals needed: ${approvals.map((a) => a.role).join(", ")}.`,
      sc.recommendation.conditions.length ? `Before deploying: ${sc.recommendation.conditions.slice(0, 3).join(" ")}${sc.recommendation.conditions.length > 3 ? ` (+${sc.recommendation.conditions.length - 3} more)` : ""}` : "No pre-deployment conditions.",
      `Rollback trigger: ${triggers[0]}.`,
    ],
    auditor: [
      `Evidence: ${plural(pulls, "PR")} and ${plural(commits, "commit")} in the window ${ctx.window.start ? fmtUtc(ctx.window.start) : "start of history"} → ${fmtUtc(ctx.window.end)}.`,
      `Controls: ${controls.length - exceptions - actions - notEvidenced} satisfied, ${exceptions} exceptions, ${actions} action required, ${notEvidenced} not evidenced.`,
      `Every score traces to ${plural(firedRules, "recorded rule evaluation")} with evidence. The result can be reproduced from the input hash.`,
      conf.score < 75 ? `Evidence limitations reduce confidence to ${conf.score}/100. See the confidence explanations.` : `Evidence coverage is good (confidence ${conf.score}/100).`,
    ],
    complianceOfficer: [
      controlAreas.length ? `Relevant control areas: ${controlAreas.join("; ")}.` : "No specific regulated control areas detected. General change management applies.",
      exceptions + actions ? `${exceptions + actions} control item(s) need attention: ${controls.filter((c) => c.status === "Exception" || c.status === "Action required").map((c) => c.control.toLowerCase()).join(", ")}.` : "No control exceptions detected.",
      "Segregation of duties couldn't be verified from imported data. Confirm it in the source-control audit log.",
      `Recommendation "${dec}" recorded by Release Intelligence Engine v${ENGINE_VERSION}, ready for the change record and evidence pack.`,
    ],
  };

  return {
    version: NARRATIVE_VERSION,
    executiveSummary,
    technicalSummary: { body: technicalBody, facts },
    businessImpact: { level: sc.businessImpact.level, body: businessBody, affectedAreas, controlAreas },
    riskContributors,
    mitigatingFactors: { present, gaps },
    deploymentStrategy: { approach, window, approvals, preDeployment: sc.recommendation.conditions, rolloutSteps, monitoring, goNoGo },
    rollbackRecommendation: { complexity: rb.level, estimatedTime, triggers, steps, prerequisites, pointOfNoReturn },
    auditNarrative: { paragraphs, controls, reproducibility: "" },
    audiences,
  };
}

/** Render a narrative as a Markdown document (evidence pack / change record). */
export function renderMarkdown(n: RiskNarrative, meta: { repository: string; tag: string; engineVersion: string; inputHash: string; assessedAt?: string }): string {
  const ev = (e: Evidence[]) => (e.length ? ` (evidence: ${refs(e, 6)})` : "");
  const L: string[] = [];
  L.push(`# Release risk assessment: ${meta.repository} ${meta.tag}`, "");
  L.push(`> ${n.executiveSummary.headline}`, "");
  L.push(`Engine v${meta.engineVersion} · Narrative v${n.version}${meta.assessedAt ? ` · Assessed ${meta.assessedAt}` : ""} · Input hash \`${meta.inputHash.slice(0, 16)}…\``, "");
  L.push("## Executive summary", "", n.executiveSummary.body, "", `**Bottom line:** ${n.executiveSummary.bottomLine}`, "");
  L.push("## Technical summary", "", n.technicalSummary.body, "", "| Fact | Value |", "|---|---|", ...n.technicalSummary.facts.map((f) => `| ${f.label} | ${f.value} |`), "");
  L.push("## Business impact", "", n.businessImpact.body, "");
  if (n.businessImpact.affectedAreas.length) L.push(...n.businessImpact.affectedAreas.map((a) => `- **${a.area}:** ${a.consequence}`), "");
  if (n.businessImpact.controlAreas.length) L.push("Relevant control areas (indicative):", ...n.businessImpact.controlAreas.map((c) => `- ${c}`), "");
  L.push("## Risk contributors", "", "| # | Factor | Points | Share | Why |", "|---|---|---|---|---|", ...n.riskContributors.map((c) => `| ${c.rank} | ${c.factor} | +${c.points} | ${c.sharePct}% | ${c.why}${ev(c.evidence)} |`), "");
  L.push("## Mitigating factors", "");
  L.push(...(n.mitigatingFactors.present.length ? n.mitigatingFactors.present.map((m) => `- **${m.factor}** (${m.points}): ${m.why}${ev(m.evidence)}`) : ["- None detected."]), "");
  if (n.mitigatingFactors.gaps.length) L.push("**Missing mitigations**", ...n.mitigatingFactors.gaps.map((g) => `- ${g}`), "");
  const d = n.deploymentStrategy;
  L.push("## Deployment strategy", "", `**Approach:** ${d.approach}  `, `**Window:** ${d.window}`, "");
  L.push("**Required approvals**", ...d.approvals.map((a) => `- ${a.role}: ${a.reason}`), "");
  if (d.preDeployment.length) L.push("**Pre-deployment conditions**", ...d.preDeployment.map((c) => `- [ ] ${c}`), "");
  L.push("**Rollout**", ...d.rolloutSteps.map((s, i) => `${i + 1}. ${s}`), "", "**Monitor**", ...d.monitoring.map((m) => `- ${m}`), "", "**Go / no-go**", ...d.goNoGo.map((g) => `- ${g}`), "");
  const r = n.rollbackRecommendation;
  L.push("## Rollback recommendation", "", `**Complexity:** ${r.complexity} · **Estimated time:** ${r.estimatedTime}`, "");
  if (r.pointOfNoReturn) L.push(`**Point of no return:** ${r.pointOfNoReturn}`, "");
  L.push("**Roll back if**", ...r.triggers.map((t) => `- ${t}`), "", "**Steps**", ...r.steps.map((s, i) => `${i + 1}. ${s}`), "", "**Prerequisites**", ...r.prerequisites.map((p) => `- [ ] ${p}`), "");
  L.push("## Audit narrative", "", ...n.auditNarrative.paragraphs.flatMap((p) => [p, ""]));
  L.push("| Control | Status | Detail |", "|---|---|---|", ...n.auditNarrative.controls.map((c) => `| ${c.control} | ${c.status} | ${c.detail}${ev(c.evidence)} |`), "");
  L.push(n.auditNarrative.reproducibility, "");
  L.push("## Audience briefs", "");
  for (const [k, title] of [["cto", "CTO"], ["releaseManager", "Release Manager"], ["auditor", "Auditor"], ["complianceOfficer", "Compliance Officer"]] as const) {
    L.push(`**${title}**`, ...n.audiences[k].map((x) => `- ${x}`), "");
  }
  return L.join("\n");
}

export type { Explanation };
