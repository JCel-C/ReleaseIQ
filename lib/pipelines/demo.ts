import type { Release } from "../types";
import { summarize, type ChangePipelines, type PipelineRun, type RunStatus, type Stage } from "./types";

/**
 * CI/CD runs for the Contoso Bank demo releases: each team on a different tool, so the demo shows
 * GitHub Actions, the AWS Developer Tools suite, Azure Pipelines, Jenkins and GitLab CI.
 * Deterministic and browser-safe.
 */

type Tool = "github" | "aws" | "azure" | "jenkins" | "gitlab";
const TOOL_OF: Record<string, Tool> = {
  "payments-api": "aws",
  "identity-svc": "github",
  "checkout-web": "github",
  "pricing-engine": "gitlab",
  "search-indexer": "github",
  "ledger-core": "jenkins",
  "mobile-bff": "azure",
  notifications: "aws",
  "data-pipeline": "azure",
};

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const sha = (seed: string) => Array.from({ length: 5 }, (_, i) => hash(`${seed}:${i}`).toString(16).padStart(8, "0")).join("").slice(0, 40);
const MONTHS: Record<string, string> = { Nov: "11", Dec: "12" };
const isoOf = (s: string, addMin = 0) => {
  const m = s.match(/(\w{3}) (\d{1,2}), (\d{2}):(\d{2})/);
  const d = m ? new Date(`2026-${MONTHS[m[1]] ?? "11"}-${m[2].padStart(2, "0")}T${m[3]}:${m[4]}:00Z`) : new Date("2026-11-27T10:00:00Z");
  return new Date(d.getTime() - 2 * 3600_000 + addMin * 60_000).toISOString(); // SAST → UTC
};

export function demoPipelines(r: Release): ChangePipelines {
  const tool = TOOL_OF[r.service] ?? "github";
  const commit = sha(`${r.id}:${r.version}`);
  const failing = r.signals.failingTests > 0;
  const deployed = r.status === "Deployed" || r.status === "Rolled back";
  const reachedStaging = deployed || r.status === "Approved" || r.status === "Pending approval";
  const testStatus: RunStatus = failing ? "failed" : "succeeded";
  const st = (name: string, status: RunStatus): Stage => ({ name, status });
  const after = (s: RunStatus, ok: boolean): RunStatus => (s === "failed" ? "cancelled" : ok ? "succeeded" : "other");
  const start = isoOf(r.createdAt);
  const base = { commitSha: commit, branch: "main", startedAt: start, finishedAt: isoOf(r.createdAt, 24) };
  const runs: PipelineRun[] = [];
  const repo = `contoso/${r.service}`;

  if (tool === "aws") {
    const pipeline = `${r.service}-release`;
    const prodStatus: RunStatus = failing ? "cancelled" : deployed ? "succeeded" : reachedStaging ? "running" : "other";
    runs.push({ ...base, provider: "aws", runId: `codebuild-${r.id}`, tool: "AWS CodeBuild", kind: "build", pipeline: `${r.service}-build`, status: testStatus, environment: null, stages: [st("Install", "succeeded"), st("Pre build", "succeeded"), st("Build", testStatus), st("Upload artifacts", after(testStatus, true))], url: "https://us-east-1.console.aws.amazon.com/codesuite/codebuild/projects", finishedAt: isoOf(r.createdAt, 9) });
    runs.push({ ...base, provider: "aws", runId: `codepipeline-${r.id}`, tool: "AWS CodePipeline", kind: "pipeline", pipeline, status: failing ? "failed" : deployed ? "succeeded" : "running", environment: null, stages: [st("Source", "succeeded"), st("Build", testStatus), st("Deploy-Staging", after(testStatus, reachedStaging)), st("Approval", failing ? "cancelled" : deployed ? "succeeded" : "running"), st("Deploy-Production", prodStatus)], url: `https://us-east-1.console.aws.amazon.com/codesuite/codepipeline/pipelines/${pipeline}/view`, finishedAt: failing || deployed ? base.finishedAt : null });
    if (!failing && reachedStaging) runs.push({ ...base, provider: "aws", runId: `codedeploy-${r.id}-stg`, tool: "AWS CodeDeploy", kind: "deploy", pipeline: `${r.service} / staging`, status: "succeeded", environment: "staging", stages: [], url: "https://us-east-1.console.aws.amazon.com/codesuite/codedeploy/deployments", startedAt: isoOf(r.createdAt, 12), finishedAt: isoOf(r.createdAt, 16) });
    if (deployed) runs.push({ ...base, provider: "aws", runId: `codedeploy-${r.id}-prd`, tool: "AWS CodeDeploy", kind: "deploy", pipeline: `${r.service} / production`, status: r.status === "Rolled back" ? "failed" : "succeeded", environment: "production", stages: [], url: "https://us-east-1.console.aws.amazon.com/codesuite/codedeploy/deployments", startedAt: isoOf(r.createdAt, 20), finishedAt: isoOf(r.createdAt, 24) });
  } else if (tool === "github") {
    runs.push({ ...base, provider: "github", runId: `run-${r.id}-ci`, tool: "GitHub Actions", kind: "pipeline", pipeline: "CI", status: testStatus, environment: null, stages: [st("lint", "succeeded"), st("unit-tests", testStatus), st("integration-tests", after(testStatus, true)), st("build-image", after(testStatus, true))], url: `https://github.com/${repo}/actions` });
    if (!failing && reachedStaging) runs.push({ ...base, provider: "github", runId: `run-${r.id}-cd`, tool: "GitHub Actions", kind: "deploy", pipeline: "Deploy", status: deployed ? "succeeded" : "running", environment: deployed ? "production" : "staging", stages: [st("deploy-staging", "succeeded"), st("smoke-tests", "succeeded"), st("deploy-production", deployed ? "succeeded" : "running")], url: `https://github.com/${repo}/actions`, startedAt: isoOf(r.createdAt, 12), finishedAt: deployed ? base.finishedAt : null });
  } else if (tool === "azure") {
    runs.push({ ...base, provider: "azure", runId: `build-${r.id}`, tool: "Azure Pipelines", kind: "pipeline", pipeline: `${r.service}-ci-cd`, status: failing ? "failed" : deployed ? "succeeded" : reachedStaging ? "running" : "succeeded", environment: null, stages: [st("Build", "succeeded"), st("Test", testStatus), st("Deploy to UAT", after(testStatus, reachedStaging)), st("Deploy to Production", failing ? "cancelled" : deployed ? "succeeded" : reachedStaging ? "running" : "other")], url: "https://dev.azure.com/contoso/Platform/_build" });
  } else if (tool === "jenkins") {
    runs.push({ ...base, provider: "jenkins", runId: `${r.service}#${hash(r.id) % 900 + 100}`, tool: "Jenkins", kind: "pipeline", pipeline: `${r.service}/main`, status: testStatus, environment: null, stages: [st("Checkout", "succeeded"), st("Build", "succeeded"), st("Unit tests", testStatus), st("SonarQube", after(testStatus, true)), st("Package", after(testStatus, true))], url: "https://jenkins.contoso.example/job/ledger-core/" });
    if (!failing && reachedStaging) runs.push({ ...base, provider: "jenkins", runId: `${r.service}-deploy#${hash(r.id) % 90 + 10}`, tool: "Jenkins", kind: "deploy", pipeline: `${r.service}-deploy`, status: deployed ? "succeeded" : "running", environment: deployed ? "production" : "staging", stages: [st("Deploy staging", "succeeded"), st("Deploy production", deployed ? "succeeded" : "running")], url: "https://jenkins.contoso.example/job/ledger-core-deploy/", startedAt: isoOf(r.createdAt, 12), finishedAt: deployed ? base.finishedAt : null });
  } else {
    runs.push({ ...base, provider: "gitlab", runId: `${repo}#${hash(r.id) % 9000 + 1000}`, tool: "GitLab CI", kind: reachedStaging && !failing ? "deploy" : "pipeline", pipeline: repo, status: failing ? "failed" : deployed || !reachedStaging ? "succeeded" : "running", environment: !failing && reachedStaging ? "staging" : null, stages: [st("build", "succeeded"), st("test", testStatus), st("deploy-staging", after(testStatus, reachedStaging)), st("deploy-production", failing ? "cancelled" : deployed ? "succeeded" : "other")], url: `https://gitlab.com/${repo}/-/pipelines` });
  }
  return { ...summarize(runs), sources: ["GitHub Actions", "AWS Developer Tools", "Azure Pipelines", "Jenkins", "GitLab CI"], commits: 1 };
}
