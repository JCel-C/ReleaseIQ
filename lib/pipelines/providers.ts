import type { GitHubClient } from "../server/github";
import { amzDate, sigV4Authorization } from "./sigv4";
import { environmentOf, normStatus, worst, type PipelineRun, type Stage } from "./types";

/**
 * One client per CI/CD tool. Each returns recent runs normalised to PipelineRun, keeping only runs
 * whose commit is in `shas` (the commits of the releases and pull requests Release Steward tracks), and
 * fetches stage detail only for those. Calls are bounded so a sync stays quick.
 */

export interface FetchContext {
  repoFullName: string; // owner/name on GitHub
  shas: Set<string>;
  /** Run ids already cached as finished: their stages are kept, so no detail call is made. */
  done?: Set<string>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const matches = (ctx: FetchContext, sha: string | null | undefined) => !!sha && ctx.shas.has(sha.toLowerCase());
const MAX_DETAIL = 12;
const wantDetail = (ctx: FetchContext, runId: string, n: number) => !ctx.done?.has(runId) && n < MAX_DETAIL;

async function http(url: string, init: RequestInit, label: string): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ProviderError(`Couldn't reach ${label}: ${e instanceof Error ? e.message : "network error"}`);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text.slice(0, 300);
  }
  return { status: res.status, body };
}
const explain = (label: string, status: number) =>
  status === 401 ? `${label} rejected the credentials (401).` : status === 403 ? `${label} refused access (403). The credentials need read access to pipelines.` : status === 404 ? `${label}: not found (404). Check the URL or names.` : `${label} returned HTTP ${status}.`;

// ------------------------------------------------------------------ GitHub Actions (+ deployments)

export async function githubRuns(gh: GitHubClient, ctx: FetchContext): Promise<PipelineRun[]> {
  const out: PipelineRun[] = [];
  const runs = await gh.get<{ workflow_runs?: { id: number; name: string; path?: string; head_sha: string; head_branch: string | null; status: string; conclusion: string | null; event: string; html_url: string; run_started_at?: string; created_at: string; updated_at: string }[] }>(`/repos/${ctx.repoFullName}/actions/runs?per_page=50`);
  let detail = 0;
  for (const r of runs.workflow_runs ?? []) {
    if (!matches(ctx, r.head_sha)) continue;
    let stages: Stage[] = [];
    if (wantDetail(ctx, `run-${r.id}`, detail)) {
      detail++;
      const jobs = await gh.get<{ jobs?: { name: string; status: string; conclusion: string | null }[] }>(`/repos/${ctx.repoFullName}/actions/runs/${r.id}/jobs?per_page=50`).catch(() => ({ jobs: [] }));
      stages = (jobs.jobs ?? []).map((j) => ({ name: j.name, status: j.status === "completed" ? normStatus(j.conclusion) : normStatus(j.status) }));
    }
    const deploy = /deploy|release|\bcd\b/i.test(`${r.name} ${r.path ?? ""}`) || r.event === "deployment";
    out.push({ provider: "github", runId: `run-${r.id}`, tool: "GitHub Actions", kind: deploy ? "deploy" : "pipeline", pipeline: r.name, status: r.status === "completed" ? normStatus(r.conclusion) : normStatus(r.status), commitSha: r.head_sha.toLowerCase(), branch: r.head_branch, environment: deploy ? environmentOf(r.name) : null, stages, url: r.html_url, startedAt: iso(r.run_started_at ?? r.created_at), finishedAt: r.status === "completed" ? iso(r.updated_at) : null });
  }
  // GitHub deployments carry the real environment name
  const deps = await gh.get<{ id: number; sha: string; ref: string; environment: string; created_at: string }[]>(`/repos/${ctx.repoFullName}/deployments?per_page=30`).catch(() => []);
  for (const d of deps) {
    if (!matches(ctx, d.sha) || detail++ >= MAX_DETAIL * 2) continue;
    const statuses = await gh.get<{ state: string; created_at: string; target_url?: string; log_url?: string }[]>(`/repos/${ctx.repoFullName}/deployments/${d.id}/statuses?per_page=1`).catch(() => []);
    const s = statuses[0];
    out.push({ provider: "github", runId: `deployment-${d.id}`, tool: "GitHub deployments", kind: "deploy", pipeline: `Deploy to ${d.environment}`, status: normStatus(s?.state ?? "pending"), commitSha: d.sha.toLowerCase(), branch: d.ref, environment: d.environment.toLowerCase(), stages: [], url: s?.log_url || s?.target_url || `https://github.com/${ctx.repoFullName}/deployments`, startedAt: iso(d.created_at), finishedAt: iso(s?.created_at) });
  }
  return out;
}

// ------------------------------------------------------------------ AWS Developer Tools

export interface AwsCreds {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

/** Call an AWS JSON 1.1 API (CodePipeline, CodeBuild, CodeDeploy) with SigV4. */
export async function awsCall<T>(c: AwsCreds, service: "codepipeline" | "codebuild" | "codedeploy", target: string, payload: Record<string, unknown>): Promise<T> {
  const host = `${service}.${c.region}.amazonaws.com`;
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { host, "x-amz-date": amzDate(), "x-amz-target": target, "content-type": "application/x-amz-json-1.1" };
  const authorization = sigV4Authorization({ method: "POST", url: `https://${host}/`, region: c.region, service, headers, body, accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey });
  const res = await http(`https://${host}/`, { method: "POST", headers: { ...headers, authorization }, body }, `AWS ${service}`);
  if (res.status !== 200) {
    const b = res.body as { __type?: string; message?: string; Message?: string } | null;
    const type = (b?.__type ?? "").split("#").pop();
    if (type === "UnrecognizedClientException" || type === "InvalidSignatureException") throw new ProviderError("AWS rejected the access key (check the key ID and secret).", 401);
    if (type === "AccessDeniedException") throw new ProviderError(`AWS denied ${target.split(".")[1]}: attach the read-only policy shown on the Connectors page.`, 403);
    throw new ProviderError(`AWS ${service} ${target.split(".")[1]} failed: ${b?.message ?? b?.Message ?? `HTTP ${res.status}`}`, res.status);
  }
  return res.body as T;
}

const console = (region: string, path: string) => `https://${region}.console.aws.amazon.com/codesuite/${path}?region=${region}`;

export async function awsRuns(c: AwsCreds, ctx: FetchContext): Promise<PipelineRun[]> {
  const out: PipelineRun[] = [];
  let detail = 0;
  // CodePipeline: executions carry the source commit in sourceRevisions
  const pipelines = await awsCall<{ pipelines?: { name: string }[] }>(c, "codepipeline", "CodePipeline_20150709.ListPipelines", { maxResults: 25 });
  for (const p of (pipelines.pipelines ?? []).slice(0, 15)) {
    const ex = await awsCall<{ pipelineExecutionSummaries?: { pipelineExecutionId: string; status: string; startTime?: number; lastUpdateTime?: number; sourceRevisions?: { revisionId?: string }[] }[] }>(c, "codepipeline", "CodePipeline_20150709.ListPipelineExecutions", { pipelineName: p.name, maxResults: 25 });
    for (const e of ex.pipelineExecutionSummaries ?? []) {
      const sha = (e.sourceRevisions ?? []).map((s) => s.revisionId ?? "").find((id) => matches(ctx, id));
      if (!sha) continue;
      let stages: Stage[] = [];
      if (wantDetail(ctx, `codepipeline-${p.name}-${e.pipelineExecutionId}`, detail)) {
        detail++;
        const acts = await awsCall<{ actionExecutionDetails?: { stageName: string; status: string; startTime?: number }[] }>(c, "codepipeline", "CodePipeline_20150709.ListActionExecutions", { pipelineName: p.name, filter: { pipelineExecutionId: e.pipelineExecutionId }, maxResults: 100 }).catch(() => ({ actionExecutionDetails: [] }));
        const byStage = new Map<string, { status: ReturnType<typeof normStatus>[]; t: number }>();
        for (const a of acts.actionExecutionDetails ?? []) {
          const s = byStage.get(a.stageName) ?? { status: [], t: a.startTime ?? 0 };
          s.status.push(normStatus(a.status));
          s.t = Math.min(s.t, a.startTime ?? s.t);
          byStage.set(a.stageName, s);
        }
        stages = [...byStage.entries()].sort((a, b) => a[1].t - b[1].t).map(([name, s]) => ({ name, status: worst(s.status) }));
      }
      out.push({ provider: "aws", runId: `codepipeline-${p.name}-${e.pipelineExecutionId}`, tool: "AWS CodePipeline", kind: "pipeline", pipeline: p.name, status: normStatus(e.status), commitSha: sha.toLowerCase(), branch: null, environment: null, stages, url: console(c.region, `codepipeline/pipelines/${encodeURIComponent(p.name)}/executions/${e.pipelineExecutionId}/timeline`), startedAt: iso(e.startTime), finishedAt: normStatus(e.status) === "running" ? null : iso(e.lastUpdateTime) });
    }
  }
  // CodeBuild: builds carry resolvedSourceVersion and phases
  const projects = await awsCall<{ projects?: string[] }>(c, "codebuild", "CodeBuild_20161006.ListProjects", { sortBy: "LAST_MODIFIED_TIME", sortOrder: "DESCENDING" });
  for (const project of (projects.projects ?? []).slice(0, 10)) {
    const ids = await awsCall<{ ids?: string[] }>(c, "codebuild", "CodeBuild_20161006.ListBuildsForProject", { projectName: project, sortOrder: "DESCENDING" });
    const batch = (ids.ids ?? []).slice(0, 20);
    if (!batch.length) continue;
    const builds = await awsCall<{ builds?: { id: string; projectName: string; buildStatus: string; startTime?: number; endTime?: number; resolvedSourceVersion?: string; sourceVersion?: string; phases?: { phaseType: string; phaseStatus?: string }[] }[] }>(c, "codebuild", "CodeBuild_20161006.BatchGetBuilds", { ids: batch });
    for (const b of builds.builds ?? []) {
      const sha = [b.resolvedSourceVersion, b.sourceVersion].find((v) => matches(ctx, v));
      if (!sha) continue;
      const stages = (b.phases ?? []).filter((ph) => !["SUBMITTED", "QUEUED", "COMPLETED"].includes(ph.phaseType)).map((ph) => ({ name: ph.phaseType.charAt(0) + ph.phaseType.slice(1).toLowerCase().replace(/_/g, " "), status: ph.phaseStatus ? normStatus(ph.phaseStatus) : ("running" as const) }));
      out.push({ provider: "aws", runId: `codebuild-${b.id}`, tool: "AWS CodeBuild", kind: "build", pipeline: b.projectName, status: normStatus(b.buildStatus), commitSha: sha.toLowerCase(), branch: null, environment: null, stages, url: console(c.region, `codebuild/projects/${encodeURIComponent(b.projectName)}/build/${encodeURIComponent(b.id)}`), startedAt: iso(b.startTime), finishedAt: iso(b.endTime) });
    }
  }
  // CodeDeploy: deployments carry the GitHub commit; the deployment group is the environment
  const apps = await awsCall<{ applications?: string[] }>(c, "codedeploy", "CodeDeploy_20141006.ListApplications", {});
  let groupsChecked = 0;
  for (const app of (apps.applications ?? []).slice(0, 10)) {
    const groups = await awsCall<{ deploymentGroups?: string[] }>(c, "codedeploy", "CodeDeploy_20141006.ListDeploymentGroups", { applicationName: app });
    for (const group of groups.deploymentGroups ?? []) {
      if (groupsChecked++ >= 20) break;
      const list = await awsCall<{ deployments?: string[] }>(c, "codedeploy", "CodeDeploy_20141006.ListDeployments", { applicationName: app, deploymentGroupName: group });
      const ids = (list.deployments ?? []).slice(0, 10);
      if (!ids.length) continue;
      const info = await awsCall<{ deploymentsInfo?: { deploymentId: string; applicationName: string; deploymentGroupName: string; status: string; createTime?: number; completeTime?: number; revision?: { gitHubLocation?: { commitId?: string; repository?: string } } }[] }>(c, "codedeploy", "CodeDeploy_20141006.BatchGetDeployments", { deploymentIds: ids });
      for (const d of info.deploymentsInfo ?? []) {
        const sha = d.revision?.gitHubLocation?.commitId;
        if (!matches(ctx, sha)) continue;
        out.push({ provider: "aws", runId: `codedeploy-${d.deploymentId}`, tool: "AWS CodeDeploy", kind: "deploy", pipeline: `${d.applicationName} / ${d.deploymentGroupName}`, status: normStatus(d.status), commitSha: sha!.toLowerCase(), branch: null, environment: environmentOf(d.deploymentGroupName) ?? d.deploymentGroupName.toLowerCase(), stages: [], url: console(c.region, `codedeploy/deployments/${d.deploymentId}`), startedAt: iso(d.createTime), finishedAt: iso(d.completeTime) });
      }
    }
  }
  return out;
}

export async function awsTest(c: AwsCreds): Promise<string> {
  const p = await awsCall<{ pipelines?: { name: string }[] }>(c, "codepipeline", "CodePipeline_20150709.ListPipelines", { maxResults: 25 });
  const b = await awsCall<{ projects?: string[] }>(c, "codebuild", "CodeBuild_20161006.ListProjects", {});
  const d = await awsCall<{ applications?: string[] }>(c, "codedeploy", "CodeDeploy_20141006.ListApplications", {});
  return `Connected to ${c.region}: ${p.pipelines?.length ?? 0} CodePipeline pipeline(s), ${b.projects?.length ?? 0} CodeBuild project(s), ${d.applications?.length ?? 0} CodeDeploy application(s).`;
}

/** The least-privilege IAM policy to attach to the access key's user or role. */
export const AWS_READ_POLICY = {
  Version: "2012-10-17",
  Statement: [
    {
      Sid: "ReleaseStewardReadPipelines",
      Effect: "Allow",
      Action: [
        "codepipeline:ListPipelines",
        "codepipeline:ListPipelineExecutions",
        "codepipeline:ListActionExecutions",
        "codebuild:ListProjects",
        "codebuild:ListBuildsForProject",
        "codebuild:BatchGetBuilds",
        "codedeploy:ListApplications",
        "codedeploy:ListDeploymentGroups",
        "codedeploy:ListDeployments",
        "codedeploy:BatchGetDeployments",
      ],
      Resource: "*",
    },
  ],
};

// ------------------------------------------------------------------ Azure Pipelines

const basicPat = (pat: string) => `Basic ${Buffer.from(`:${pat}`).toString("base64")}`;

export async function azureRuns(baseUrl: string, pat: string, projects: string[], ctx: FetchContext): Promise<PipelineRun[]> {
  const headers = { Authorization: basicPat(pat), Accept: "application/json" };
  let list = projects;
  if (!list.length) {
    const p = await http(`${baseUrl}/_apis/projects?$top=5&api-version=7.1`, { headers }, "Azure DevOps");
    if (p.status !== 200) throw new ProviderError(explain("Azure DevOps", p.status), p.status);
    list = ((p.body as { value?: { name: string }[] }).value ?? []).map((x) => x.name);
  }
  const out: PipelineRun[] = [];
  let detail = 0;
  for (const project of list.slice(0, 5)) {
    const base = `${baseUrl}/${encodeURIComponent(project)}/_apis/build/builds`;
    const res = await http(`${base}?$top=50&queryOrder=queueTimeDescending&api-version=7.1`, { headers }, "Azure Pipelines");
    if (res.status !== 200) throw new ProviderError(explain("Azure Pipelines", res.status), res.status);
    for (const b of ((res.body as { value?: { id: number; buildNumber: string; status: string; result?: string; definition?: { name: string }; sourceVersion?: string; sourceBranch?: string; startTime?: string; finishTime?: string; queueTime?: string; _links?: { web?: { href: string } } }[] }).value ?? [])) {
      if (!matches(ctx, b.sourceVersion)) continue;
      let stages: Stage[] = [];
      if (wantDetail(ctx, `build-${project}-${b.id}`, detail)) {
        detail++;
        const t = await http(`${base}/${b.id}/timeline?api-version=7.1`, { headers }, "Azure Pipelines").catch(() => ({ status: 0, body: null }));
        const recs = t.status === 200 ? ((t.body as { records?: { type: string; name: string; state?: string; result?: string; order?: number }[] }).records ?? []) : [];
        stages = recs.filter((r) => r.type === "Stage").sort((x, y) => (x.order ?? 0) - (y.order ?? 0)).map((r) => ({ name: r.name, status: r.state === "completed" ? normStatus(r.result) : normStatus(r.state) }));
      }
      const name = b.definition?.name ?? `Build ${b.buildNumber}`;
      out.push({ provider: "azure", runId: `build-${project}-${b.id}`, tool: "Azure Pipelines", kind: "pipeline", pipeline: name, status: b.status === "completed" ? normStatus(b.result) : normStatus(b.status), commitSha: b.sourceVersion!.toLowerCase(), branch: b.sourceBranch?.replace(/^refs\/heads\//, "") ?? null, environment: null, stages, url: b._links?.web?.href ?? `${baseUrl}/${encodeURIComponent(project)}/_build/results?buildId=${b.id}`, startedAt: iso(b.startTime ?? b.queueTime), finishedAt: iso(b.finishTime) });
    }
  }
  return out;
}

export async function azureTest(baseUrl: string, pat: string): Promise<string> {
  const p = await http(`${baseUrl}/_apis/projects?$top=5&api-version=7.1`, { headers: { Authorization: basicPat(pat), Accept: "application/json" } }, "Azure DevOps");
  if (p.status !== 200) throw new ProviderError(explain("Azure DevOps", p.status), p.status);
  const v = p.body as { count?: number; value?: { name: string }[] };
  return `Connected. ${v.count ?? v.value?.length ?? 0} project(s) visible${v.value?.length ? `: ${v.value.map((x) => x.name).join(", ")}` : ""}.`;
}

// ------------------------------------------------------------------ Jenkins

const jobPath = (job: string) => job.split("/").filter(Boolean).map((p) => `/job/${encodeURIComponent(p)}`).join("");

export async function jenkinsRuns(baseUrl: string, user: string | null, token: string, jobs: string[], ctx: FetchContext): Promise<PipelineRun[]> {
  const headers: Record<string, string> = { Accept: "application/json", ...(user ? { Authorization: `Basic ${Buffer.from(`${user}:${token}`).toString("base64")}` } : {}) };
  const out: PipelineRun[] = [];
  let detail = 0;
  for (const job of jobs.slice(0, 20)) {
    const res = await http(`${baseUrl}${jobPath(job)}/api/json?tree=name,url,builds[number,url,result,building,timestamp,duration,actions[lastBuiltRevision[SHA1,branch[name]]]]{0,25}`, { headers }, "Jenkins");
    if (res.status !== 200) throw new ProviderError(`${explain("Jenkins", res.status)} (job "${job}")`, res.status);
    for (const b of ((res.body as { builds?: { number: number; url: string; result: string | null; building: boolean; timestamp: number; duration: number; actions?: ({ lastBuiltRevision?: { SHA1?: string; branch?: { name: string }[] } } | null)[] }[] }).builds ?? [])) {
      const rev = (b.actions ?? []).find((a) => a?.lastBuiltRevision)?.lastBuiltRevision;
      if (!matches(ctx, rev?.SHA1)) continue;
      let stages: Stage[] = [];
      if (wantDetail(ctx, `${job}#${b.number}`, detail)) {
        detail++;
        const wf = await http(`${b.url.replace(/\/$/, "")}/wfapi/describe`, { headers }, "Jenkins").catch(() => ({ status: 0, body: null }));
        if (wf.status === 200) stages = ((wf.body as { stages?: { name: string; status: string }[] }).stages ?? []).map((s) => ({ name: s.name, status: normStatus(s.status === "SUCCESS" ? "success" : s.status === "IN_PROGRESS" ? "running" : s.status === "NOT_EXECUTED" ? "skipped" : s.status) }));
      }
      out.push({ provider: "jenkins", runId: `${job}#${b.number}`, tool: "Jenkins", kind: /deploy|release/i.test(job) ? "deploy" : "pipeline", pipeline: job, status: b.building ? "running" : normStatus(b.result === "SUCCESS" ? "success" : b.result), commitSha: rev!.SHA1!.toLowerCase(), branch: rev?.branch?.[0]?.name?.replace(/^(refs\/remotes\/)?origin\//, "") ?? null, environment: /deploy|release/i.test(job) ? environmentOf(job) : null, stages, url: b.url, startedAt: iso(b.timestamp), finishedAt: b.building ? null : iso(b.timestamp + b.duration) });
    }
  }
  return out;
}

export async function jenkinsTest(baseUrl: string, user: string | null, token: string): Promise<string> {
  const headers: Record<string, string> = { Accept: "application/json", ...(user ? { Authorization: `Basic ${Buffer.from(`${user}:${token}`).toString("base64")}` } : {}) };
  const r = await http(`${baseUrl}/api/json?tree=jobs[name]`, { headers }, "Jenkins");
  if (r.status !== 200) throw new ProviderError(explain("Jenkins", r.status), r.status);
  const jobs = (r.body as { jobs?: { name: string }[] }).jobs ?? [];
  return `Connected. ${jobs.length} top-level job(s)${jobs.length ? `: ${jobs.slice(0, 6).map((j) => j.name).join(", ")}` : ""}.`;
}

// ------------------------------------------------------------------ GitLab CI

export async function gitlabRuns(baseUrl: string, token: string, projects: string[], ctx: FetchContext): Promise<PipelineRun[]> {
  const headers = { "PRIVATE-TOKEN": token, Accept: "application/json" };
  const out: PipelineRun[] = [];
  let detail = 0;
  for (const project of projects.slice(0, 10)) {
    const base = `${baseUrl}/api/v4/projects/${encodeURIComponent(project)}`;
    const res = await http(`${base}/pipelines?per_page=50&order_by=id&sort=desc`, { headers }, "GitLab");
    if (res.status !== 200) throw new ProviderError(`${explain("GitLab", res.status)} (project "${project}")`, res.status);
    for (const p of (res.body as { id: number; sha: string; ref: string; status: string; web_url: string; created_at: string; updated_at: string }[]) ?? []) {
      if (!matches(ctx, p.sha)) continue;
      let stages: Stage[] = [];
      let environment: string | null = null;
      if (wantDetail(ctx, `${project}#${p.id}`, detail)) {
        detail++;
        const j = await http(`${base}/pipelines/${p.id}/jobs?per_page=100`, { headers }, "GitLab").catch(() => ({ status: 0, body: null }));
        const jobs = j.status === 200 ? (j.body as { stage: string; status: string; id: number; name: string; environment?: { name?: string } | null }[]) : [];
        const byStage = new Map<string, ReturnType<typeof normStatus>[]>();
        for (const x of [...jobs].sort((a, b) => a.id - b.id)) byStage.set(x.stage, [...(byStage.get(x.stage) ?? []), normStatus(x.status)]);
        stages = [...byStage.entries()].map(([name, st]) => ({ name, status: worst(st) }));
        environment = jobs.find((x) => x.environment?.name && x.status === "success")?.environment?.name?.toLowerCase() ?? null;
      }
      out.push({ provider: "gitlab", runId: `${project}#${p.id}`, tool: "GitLab CI", kind: environment ? "deploy" : "pipeline", pipeline: project, status: normStatus(p.status), commitSha: p.sha.toLowerCase(), branch: p.ref, environment, stages, url: p.web_url, startedAt: iso(p.created_at), finishedAt: normStatus(p.status) === "running" ? null : iso(p.updated_at) });
    }
  }
  return out;
}

export async function gitlabTest(baseUrl: string, token: string): Promise<string> {
  const r = await http(`${baseUrl}/api/v4/user`, { headers: { "PRIVATE-TOKEN": token, Accept: "application/json" } }, "GitLab");
  if (r.status !== 200) throw new ProviderError(explain("GitLab", r.status), r.status);
  return `Connected as ${(r.body as { username?: string }).username ?? "your GitLab user"}.`;
}
