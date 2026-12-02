/** CI/CD pipeline runs, normalised across GitHub Actions, AWS, Azure Pipelines, Jenkins and GitLab CI. */

export type PipelineProvider = "github" | "aws" | "azure" | "jenkins" | "gitlab";
export type RunStatus = "succeeded" | "failed" | "running" | "cancelled" | "other";
export type RunKind = "pipeline" | "build" | "deploy";

export interface Stage {
  name: string;
  status: RunStatus;
}

export interface PipelineRun {
  provider: PipelineProvider;
  runId: string;
  tool: string; // "GitHub Actions", "AWS CodePipeline", "AWS CodeBuild", "AWS CodeDeploy", "Azure Pipelines", "Jenkins", "GitLab CI"
  kind: RunKind;
  pipeline: string;
  status: RunStatus;
  commitSha: string;
  branch: string | null;
  environment: string | null;
  stages: Stage[];
  url: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export const PROVIDER_NAME: Record<PipelineProvider, string> = { github: "GitHub Actions", aws: "AWS Developer Tools", azure: "Azure Pipelines", jenkins: "Jenkins", gitlab: "GitLab CI" };

/** Map each tool's status words onto one set. */
export function normStatus(raw: string | null | undefined): RunStatus {
  const s = (raw ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (["succeeded", "success", "successful", "completed", "passed", "ok", "ready"].includes(s)) return "succeeded";
  if (["failed", "failure", "fault", "timedout", "error", "errored", "partiallysucceeded", "unstable", "actionrequired", "startupfailure"].includes(s)) return "failed";
  if (["inprogress", "running", "queued", "pending", "notstarted", "created", "baking", "stopping", "waiting", "requested", "building", "preparing", "scheduled", "manual"].includes(s)) return "running";
  if (["cancelled", "canceled", "stopped", "aborted", "abandoned", "superseded", "skipped", "cancelling"].includes(s)) return "cancelled";
  return "other";
}

/** Deploy environments named in stage, job or group names: "Deploy-Production" → "production". */
export function environmentOf(name: string): string | null {
  const n = name.toLowerCase();
  if (/\bprod(uction)?\b|[-_ ]prod(uction)?\b|^prod/.test(n) && !/pre-?prod/.test(n)) return "production";
  if (/pre-?prod/.test(n)) return "pre-production";
  if (/\bstag(e|ing)\b|[-_ ]staging/.test(n) && !/^stage\d*$/.test(n)) return "staging";
  if (/\buat\b|[-_ ]uat\b/.test(n)) return "uat";
  if (/\bqa\b|[-_ ]qa\b/.test(n)) return "qa";
  if (/\bdev(elopment)?\b|[-_ ]dev\b/.test(n) && /deploy|env|dev(elopment)?$/.test(n)) return "development";
  return null;
}

/** The worst status of a set (for a stage made of several actions/jobs). */
export function worst(statuses: RunStatus[]): RunStatus {
  for (const s of ["failed", "running", "cancelled", "other", "succeeded"] as RunStatus[]) if (statuses.includes(s)) return s;
  return "other";
}

export interface PipelineSummary {
  runs: PipelineRun[];
  succeeded: number;
  failed: number;
  running: number;
  /** Environments a successful deploy (or deploy stage) reached, e.g. ["staging", "production"]. */
  deployedTo: string[];
  tools: string[];
  /** Latest run per pipeline (what the policy judges). */
  latest: PipelineRun[];
}

/** Pipeline runs for one release or pull request, as the screens show them. */
export interface ChangePipelines extends PipelineSummary {
  /** Tools that could report runs: GitHub Actions plus connected tools. */
  sources: string[];
  /** Commits the change is made of (what runs are matched against). */
  commits: number;
}

export function summarize(runs: PipelineRun[]): PipelineSummary {
  const sorted = [...runs].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  const latestBy = new Map<string, PipelineRun>();
  for (const r of sorted) if (!latestBy.has(`${r.tool}:${r.pipeline}`)) latestBy.set(`${r.tool}:${r.pipeline}`, r);
  const latest = [...latestBy.values()];
  const envs = new Set<string>();
  for (const r of sorted) {
    if (r.kind === "deploy" && r.status === "succeeded" && r.environment) envs.add(r.environment);
    for (const s of r.stages) if (s.status === "succeeded") {
      const e = environmentOf(s.name);
      if (e && /deploy|release|prod|stag|uat|qa/i.test(s.name)) envs.add(e);
    }
  }
  const order = ["development", "qa", "uat", "staging", "pre-production", "production"];
  return {
    runs: sorted,
    succeeded: latest.filter((r) => r.status === "succeeded").length,
    failed: latest.filter((r) => r.status === "failed").length,
    running: latest.filter((r) => r.status === "running").length,
    deployedTo: [...envs].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
    tools: [...new Set(sorted.map((r) => r.tool))],
    latest,
  };
}
