// CI/CD pipelines: AWS SigV4 signing, status/environment normalisation, the five providers
// (GitHub Actions, AWS CodePipeline/CodeBuild/CodeDeploy, Azure Pipelines, Jenkins, GitLab CI)
// matched to a release's commits, connector settings, the "pipeline passed" policy and the
// methodology practice. Simulated APIs; in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { sigV4Authorization, amzDate } = await import("../lib/pipelines/sigv4");
const T = await import("../lib/pipelines/types");

// ------------------------------------------------------------------ pure
test("SigV4 matches AWS's published example (IAM ListUsers)", () => {
  const auth = sigV4Authorization({
    method: "GET",
    url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
    region: "us-east-1",
    service: "iam",
    headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8", host: "iam.amazonaws.com", "x-amz-date": "20150830T123600Z" },
    body: "",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  });
  assert.equal(auth, "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7");
  assert.equal(amzDate(new Date("2026-12-01T08:05:09.123Z")), "20261201T080509Z");
});

test("each tool's status words and environment names map onto one set", () => {
  const cases: [string, string][] = [["Succeeded", "succeeded"], ["SUCCESS", "succeeded"], ["completed", "succeeded"], ["FAILED", "failed"], ["partiallySucceeded", "failed"], ["UNSTABLE", "failed"], ["TIMED_OUT", "failed"], ["InProgress", "running"], ["queued", "running"], ["Stopped", "cancelled"], ["ABORTED", "cancelled"], ["Superseded", "cancelled"], ["weird", "other"]];
  for (const [raw, want] of cases) assert.equal(T.normStatus(raw), want, raw);
  assert.equal(T.environmentOf("Deploy-Production"), "production");
  assert.equal(T.environmentOf("payments-prod"), "production");
  assert.equal(T.environmentOf("Deploy to PreProd"), "pre-production");
  assert.equal(T.environmentOf("deploy-staging"), "staging");
  assert.equal(T.environmentOf("Deploy to UAT"), "uat");
  assert.equal(T.environmentOf("Unit tests"), null);
  assert.equal(T.environmentOf("Stage1"), null);
});

test("summary: latest run per pipeline decides; environments reached are ordered dev → prod", () => {
  const run = (o: Partial<import("../lib/pipelines/types").PipelineRun>) => ({ provider: "github" as const, runId: "x", tool: "GitHub Actions", kind: "pipeline" as const, pipeline: "CI", status: "succeeded" as const, commitSha: "a", branch: null, environment: null, stages: [], url: "#", startedAt: "2026-11-01T10:00:00Z", finishedAt: null, ...o });
  const s = T.summarize([
    run({ runId: "1", status: "failed", startedAt: "2026-11-01T09:00:00Z" }), // retried later
    run({ runId: "2", status: "succeeded" }),
    run({ runId: "3", tool: "AWS CodeDeploy", kind: "deploy", pipeline: "app / prod", environment: "production" }),
    run({ runId: "4", tool: "Jenkins", pipeline: "build", stages: [{ name: "Deploy staging", status: "succeeded" }, { name: "Deploy UAT", status: "succeeded" }] }),
  ]);
  assert.equal(s.latest.length, 3);
  assert.equal(s.failed, 0, "the failed run was superseded by a later pass");
  assert.equal(s.succeeded, 3);
  assert.deepEqual(s.deployedTo, ["uat", "staging", "production"]);
  assert.equal(s.runs[s.runs.length - 1].runId, "1", "newest first");
});

// ------------------------------------------------------------------ fake APIs
const sha = (s: string) => s.padStart(40, "0");
const S7 = sha("c7");
const S5 = sha("c5");
const OTHER = sha("99");
const iso = (d: string) => `${d}Z`;
const commit = (id: string, message: string, date: string) => ({ sha: sha(id), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pr = (n: number, title: string, merged: string) => ({ id: 7000 + n, number: n, title, body: "Tested in staging with screenshots.", state: "closed", draft: false, user: { login: "maya" }, head: { ref: `feat/${n}`, sha: `h${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-15T09:00:00"), updated_at: iso(merged), closed_at: iso(merged), merged_at: iso(merged) });
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Settlement retries and the dashboard, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  pulls: [pr(5, "Payments dashboard", "2026-11-17T10:00:00"), pr(7, "Fix rounding", "2026-11-19T10:00:00")],
  commits: [commit("c7", "Fix rounding (#7)", iso("2026-11-19T10:00:00")), commit("c5", "Payments dashboard (#5)", iso("2026-11-17T10:00:00")), commit("c0", "chore: init", iso("2026-11-05T10:00:00"))],
};

const calls: { host: string; path: string; target: string | null; auth: string | null }[] = [];
let awsDenied = false;
let ciStatus = "success";
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const h = new Headers(init?.headers);
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url.host !== "api.github.com" || path.includes("/actions/") || path.includes("/deployments")) calls.push({ host: url.host, path, target: h.get("x-amz-target"), auth: h.get("authorization") ?? h.get("private-token") });

  // ---- AWS (JSON 1.1, X-Amz-Target)
  if (url.host.endsWith(".amazonaws.com")) {
    if (awsDenied) return ok({ __type: "com.amazon.coral.service#AccessDeniedException", message: "not authorized" }, 400);
    const body = JSON.parse(String(init?.body ?? "{}"));
    switch (h.get("x-amz-target")) {
      case "CodePipeline_20150709.ListPipelines": return ok({ pipelines: [{ name: "payments-release" }] });
      case "CodePipeline_20150709.ListPipelineExecutions": return ok({ pipelineExecutionSummaries: [
        { pipelineExecutionId: "exec-1", status: "Succeeded", startTime: 1763550000, lastUpdateTime: 1763551800, sourceRevisions: [{ actionName: "Source", revisionId: S7 }] },
        { pipelineExecutionId: "exec-0", status: "Failed", startTime: 1763000000, lastUpdateTime: 1763000600, sourceRevisions: [{ actionName: "Source", revisionId: OTHER }] },
      ] });
      case "CodePipeline_20150709.ListActionExecutions":
        assert.equal(body.filter.pipelineExecutionId, "exec-1");
        return ok({ actionExecutionDetails: [
          { stageName: "Deploy-Production", actionName: "Deploy", status: "Succeeded", startTime: 1763551000 },
          { stageName: "Source", actionName: "Source", status: "Succeeded", startTime: 1763550000 },
          { stageName: "Build", actionName: "Build", status: "Succeeded", startTime: 1763550100 },
          { stageName: "Build", actionName: "Lint", status: "Succeeded", startTime: 1763550100 },
        ] });
      case "CodeBuild_20161006.ListProjects": return ok({ projects: ["payments-build"] });
      case "CodeBuild_20161006.ListBuildsForProject": return ok({ ids: ["payments-build:b1", "payments-build:b0"] });
      case "CodeBuild_20161006.BatchGetBuilds": return ok({ builds: [
        { id: "payments-build:b1", projectName: "payments-build", buildStatus: "SUCCEEDED", startTime: 1763549000, endTime: 1763549600, resolvedSourceVersion: S7, phases: [{ phaseType: "SUBMITTED", phaseStatus: "SUCCEEDED" }, { phaseType: "INSTALL", phaseStatus: "SUCCEEDED" }, { phaseType: "BUILD", phaseStatus: "SUCCEEDED" }, { phaseType: "UPLOAD_ARTIFACTS", phaseStatus: "SUCCEEDED" }, { phaseType: "COMPLETED" }] },
        { id: "payments-build:b0", projectName: "payments-build", buildStatus: "FAILED", resolvedSourceVersion: OTHER },
      ] });
      case "CodeDeploy_20141006.ListApplications": return ok({ applications: ["payments"] });
      case "CodeDeploy_20141006.ListDeploymentGroups": return ok({ deploymentGroups: ["payments-staging"] });
      case "CodeDeploy_20141006.ListDeployments": return ok({ deployments: ["d-1"] });
      case "CodeDeploy_20141006.BatchGetDeployments": return ok({ deploymentsInfo: [{ deploymentId: "d-1", applicationName: "payments", deploymentGroupName: "payments-staging", status: "Succeeded", createTime: 1763549700, completeTime: 1763549900, revision: { revisionType: "GitHub", gitHubLocation: { repository: "contoso/payments", commitId: S5 } } }] });
    }
    return ok({ __type: "UnknownOperationException" }, 400);
  }
  // ---- Azure Pipelines
  if (url.host === "dev.azure.com") {
    if (path === "/acme/_apis/projects") return ok({ count: 1, value: [{ name: "Payments" }] });
    if (path === "/acme/Payments/_apis/build/builds") return ok({ value: [{ id: 88, buildNumber: "20261119.1", status: "completed", result: "partiallySucceeded", definition: { name: "payments-ci" }, sourceVersion: S7, sourceBranch: "refs/heads/main", startTime: "2026-11-19T10:05:00Z", finishTime: "2026-11-19T10:20:00Z", _links: { web: { href: "https://dev.azure.com/acme/Payments/_build/results?buildId=88" } } }] });
    if (path === "/acme/Payments/_apis/build/builds/88/timeline") return ok({ records: [{ type: "Job", name: "x" }, { type: "Stage", name: "Test", state: "completed", result: "failed", order: 2 }, { type: "Stage", name: "Build", state: "completed", result: "succeeded", order: 1 }] });
    return ok({}, 404);
  }
  // ---- Jenkins
  if (url.host === "jenkins.acme.test") {
    if (path === "/api/json") return ok({ jobs: [{ name: "payments" }] });
    if (path === "/job/platform/job/payments-deploy/api/json") return ok({ builds: [{ number: 42, url: "https://jenkins.acme.test/job/platform/job/payments-deploy/42/", result: "SUCCESS", building: false, timestamp: 1763549000000, duration: 60000, actions: [{}, { lastBuiltRevision: { SHA1: S5, branch: [{ name: "origin/main" }] } }] }] });
    if (path === "/job/platform/job/payments-deploy/42/wfapi/describe") return ok({ stages: [{ name: "Deploy staging", status: "SUCCESS" }, { name: "Deploy production", status: "NOT_EXECUTED" }] });
    return ok({}, 404);
  }
  // ---- GitLab
  if (url.host === "gitlab.com") {
    if (h.get("private-token") !== "glpat-secret") return ok({ message: "401 Unauthorized" }, 401);
    if (path === "/api/v4/user") return ok({ username: "sofia" });
    if (url.href.startsWith("https://gitlab.com/api/v4/projects/acme%2Fpayments/pipelines?")) return ok([{ id: 501, sha: S7, ref: "main", status: "running", web_url: "https://gitlab.com/acme/payments/-/pipelines/501", created_at: "2026-11-19T11:00:00Z", updated_at: "2026-11-19T11:02:00Z" }]);
    if (url.href.startsWith("https://gitlab.com/api/v4/projects/acme%2Fpayments/pipelines/501/jobs")) return ok([{ id: 1, name: "compile", stage: "build", status: "success" }, { id: 2, name: "unit", stage: "test", status: "success" }, { id: 3, name: "e2e", stage: "test", status: "running" }, { id: 4, name: "deploy", stage: "deploy", status: "created", environment: { name: "production" } }]);
    return ok({}, 404);
  }
  // ---- GitHub
  const page = url.searchParams.get("page");
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && path === "/repos/contoso/payments/actions/runs") return ok({ workflow_runs: [
    { id: 9001, name: "CI", path: ".github/workflows/ci.yml", head_sha: S7, head_branch: "main", status: "completed", conclusion: ciStatus, event: "push", html_url: "https://github.com/contoso/payments/actions/runs/9001", run_started_at: "2026-11-19T10:01:00Z", created_at: "2026-11-19T10:01:00Z", updated_at: "2026-11-19T10:09:00Z" },
    { id: 9000, name: "CI", head_sha: OTHER, head_branch: "x", status: "completed", conclusion: "failure", event: "push", html_url: "#", created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z" },
  ] });
  if (method === "GET" && path === "/repos/contoso/payments/actions/runs/9001/jobs") return ok({ jobs: [{ name: "lint", status: "completed", conclusion: "success" }, { name: "test", status: "completed", conclusion: ciStatus }] });
  if (method === "GET" && path === "/repos/contoso/payments/deployments") return ok([{ id: 77, sha: S7, ref: "main", environment: "Production", created_at: "2026-11-19T12:00:00Z" }]);
  if (method === "GET" && path === "/repos/contoso/payments/deployments/77/statuses") return ok([{ state: "success", created_at: "2026-11-19T12:05:00Z", log_url: "https://github.com/contoso/payments/deployments/77" }]);
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const pl = await import("../lib/pipelines/store");
const gov = await import("../lib/governance/store");
const { evaluateConformance, METHODOLOGY_BY_ID } = await import("../lib/methodology");
const { listAudit } = await import("../lib/governance/audit");
const { POLICIES } = await import("../lib/governance/policies");
const { demoPipelines } = await import("../lib/pipelines/demo");
const { releases: demoReleases } = await import("../lib/data");
const { loadAssessmentDocument } = await import("../lib/engine");

const db = getDb();
const user = q.upsertUser(db, { id: 61, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 62, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, { id: 5151, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
const release = () => ({ type: "release" as const, repositoryId: repo.id, ref: 2, author: "sofia", assessment: loadAssessmentDocument(db, repo.id, 2)!.assessment });

test("setup: a sync fetches GitHub Actions runs and deployments for the tracked commits", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  const p = pl.changePipelines(db, user.id, release());
  assert.deepEqual(p.tools.sort(), ["GitHub Actions", "GitHub deployments"]);
  const ci = p.runs.find((r) => r.pipeline === "CI")!;
  assert.equal(ci.status, "succeeded");
  assert.deepEqual(ci.stages.map((x) => `${x.name}:${x.status}`), ["lint:succeeded", "test:succeeded"]);
  assert.deepEqual(p.deployedTo, ["production"]);
  assert.equal(p.runs.some((r) => r.commitSha === OTHER), false, "runs for other commits are ignored");
  assert.equal(calls.some((c) => c.path.endsWith("/9000/jobs")), false, "no detail calls for unmatched runs");
});

// ------------------------------------------------------------------ connectors
test("connector settings are validated; secrets are encrypted, never listed or audited", () => {
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "circleci" }), /provider/);
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "aws", username: "nope", secret: "x", region: "eu-west-1" }), /AKIA/);
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "aws", username: "AKIAIOSFODNN7EXAMPLE", secret: "x", region: "mars-1" }), /region/);
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "aws", username: "AKIAIOSFODNN7EXAMPLE", region: "eu-west-1" }), /secret/);
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "jenkins", baseUrl: "http://jenkins.acme.test", secret: "t", projects: ["a"] }), /https/);
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "jenkins", baseUrl: "https://jenkins.acme.test", secret: "t" }), /job/);
  assert.throws(() => pl.savePipelineConnector(db, user.id, "sofia", { provider: "gitlab", secret: "t", projects: ["not a path"] }), /project/);

  const aws = pl.savePipelineConnector(db, user.id, "sofia", { provider: "aws", username: "AKIAIOSFODNN7EXAMPLE", secret: "aws-secret-wJalrXUtnFEMI", region: "eu-west-1" });
  assert.equal(aws.username, "AKIA…MPLE", "the key ID is masked");
  assert.equal(aws.region, "eu-west-1");
  pl.savePipelineConnector(db, user.id, "sofia", { provider: "azure", baseUrl: "https://dev.azure.com/acme/", secret: "ado-build-pat", projects: ["Payments"] });
  pl.savePipelineConnector(db, user.id, "sofia", { provider: "jenkins", baseUrl: "https://jenkins.acme.test", username: "releaseiq", secret: "jenkins-api-token", projects: ["platform/payments-deploy"] });
  const gl = pl.savePipelineConnector(db, user.id, "sofia", { provider: "gitlab", secret: "glpat-secret", projects: ["acme/payments"] });
  assert.equal(gl.baseUrl, "https://gitlab.com", "GitLab.com by default");

  const secrets = /aws-secret-wJalrXUtnFEMI|ado-build-pat|jenkins-api-token|glpat-secret/;
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM pipeline_connectors").all()), secrets, "encrypted at rest");
  assert.doesNotMatch(JSON.stringify(pl.listPipelineConnectors(db, user.id)), secrets);
  assert.doesNotMatch(JSON.stringify(listAudit(db, { userId: user.id, action: "pipeline" })), /aws-secret|ado-build-pat|jenkins-api-token|glpat-secret|AKIAIOSFODNN7EXAMPLE/);
  assert.equal(pl.listPipelineConnectors(db, other.id).length, 0, "scoped to the workspace");
  // editing AWS without a new secret keeps the stored one (same key ID)
  pl.savePipelineConnector(db, user.id, "sofia", { provider: "aws", region: "eu-west-1" });
  assert.equal(pl.listPipelineConnectors(db, user.id).find((c) => c.provider === "aws")!.username, "AKIA…MPLE");
});

test("connection tests: AWS signs every call with SigV4 for the right service and region", async () => {
  calls.length = 0;
  const t = await pl.testPipelineConnector(db, user.id, "aws");
  assert.equal(t.ok, true, t.detail);
  assert.match(t.detail, /eu-west-1: 1 CodePipeline pipeline\(s\), 1 CodeBuild project\(s\), 1 CodeDeploy application\(s\)/);
  assert.deepEqual(calls.map((c) => c.host), ["codepipeline.eu-west-1.amazonaws.com", "codebuild.eu-west-1.amazonaws.com", "codedeploy.eu-west-1.amazonaws.com"]);
  assert.match(calls[0].auth!, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/eu-west-1\/codepipeline\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/);
  assert.equal((await pl.testPipelineConnector(db, user.id, "gitlab")).detail, "Connected as sofia.");
  assert.match((await pl.testPipelineConnector(db, user.id, "jenkins")).detail, /1 top-level job/);
  assert.equal(calls.find((c) => c.host === "jenkins.acme.test")!.auth, `Basic ${Buffer.from("releaseiq:jenkins-api-token").toString("base64")}`);
  assert.match((await pl.testPipelineConnector(db, user.id, "azure")).detail, /Payments/);
});

test("refresh matches runs from every tool to the release's commits, with stages and environments", async () => {
  calls.length = 0;
  const r = await pl.refreshPipelines(db, user.id, { force: true });
  assert.deepEqual(r.errors, []);
  const p = pl.changePipelines(db, user.id, release());
  assert.deepEqual(p.sources, ["GitHub Actions", "AWS Developer Tools", "Azure Pipelines", "GitLab CI", "Jenkins"]);
  const by = (tool: string) => p.runs.filter((x) => x.tool === tool);
  const cp = by("AWS CodePipeline")[0];
  assert.equal(cp.status, "succeeded");
  assert.deepEqual(cp.stages.map((s) => s.name), ["Source", "Build", "Deploy-Production"], "stages in start order, actions grouped");
  assert.match(cp.url, /eu-west-1\.console\.aws\.amazon\.com\/codesuite\/codepipeline\/pipelines\/payments-release\/executions\/exec-1/);
  assert.deepEqual(by("AWS CodeBuild")[0].stages.map((s) => s.name), ["Install", "Build", "Upload artifacts"]);
  assert.deepEqual([by("AWS CodeDeploy")[0].environment, by("AWS CodeDeploy")[0].commitSha], ["staging", S5]);
  const az = by("Azure Pipelines")[0];
  assert.equal(az.status, "failed", "partially succeeded counts as failed");
  assert.deepEqual(az.stages, [{ name: "Build", status: "succeeded" }, { name: "Test", status: "failed" }]);
  const jk = by("Jenkins")[0];
  assert.deepEqual([jk.kind, jk.environment, jk.branch, jk.runId], ["deploy", null, "main", "platform/payments-deploy#42"]);
  assert.deepEqual(jk.stages.map((s) => s.status), ["succeeded", "cancelled"]);
  const glr = by("GitLab CI")[0];
  assert.equal(glr.status, "running");
  assert.deepEqual(glr.stages, [{ name: "build", status: "succeeded" }, { name: "test", status: "running" }, { name: "deploy", status: "running" }]);
  assert.equal(glr.environment, null, "an unfinished deploy job doesn't count as reaching production");
  assert.deepEqual(p.deployedTo, ["staging", "production"]);
  assert.equal(p.failed, 1);
  assert.equal(p.running, 1);
  assert.equal(calls.filter((c) => c.target === "CodePipeline_20150709.ListActionExecutions").length, 1, "detail only for the matched execution");
});

test("finished runs keep their stages without another detail call; connectors aren't re-polled within minutes", async () => {
  calls.length = 0;
  await pl.refreshPipelines(db, user.id, { force: true });
  assert.equal(calls.filter((c) => c.target === "CodePipeline_20150709.ListActionExecutions").length, 0);
  assert.equal(calls.filter((c) => c.path.endsWith("/timeline")).length, 0);
  assert.equal(calls.filter((c) => c.path.endsWith("/jobs")).length, 1, "only the GitLab run that's still running");
  assert.equal(pl.changePipelines(db, user.id, release()).runs.find((r) => r.tool === "AWS CodePipeline")!.stages.length, 3);
  calls.length = 0;
  await pl.refreshPipelines(db, user.id);
  assert.equal(calls.length, 0, "fresh: nothing to do");
});

// ------------------------------------------------------------------ policy + methodology
test("'Pipeline passed before release': off by default; blocks a failed pipeline, waits for a running one", () => {
  const s = release();
  const g = gov.governanceFor(db, user.id, s);
  assert.deepEqual(g.pipelines, { runs: 8, passed: 6, failed: 1, running: 1 });
  assert.equal(g.gate.results.find((r) => r.key === "pipeline-passed")!.outcome, "off");
  gov.savePolicySetting(db, user.id, "sofia", "pipeline-passed", "block", { requireRun: 1 });
  const r = gov.governanceFor(db, user.id, s).gate.results.find((x) => x.key === "pipeline-passed")!;
  assert.equal(r.outcome, "blocked");
  assert.match(r.detail, /1 of 8 pipelines failed/);
  // once Azure passes, the running GitLab pipeline makes it wait
  db.prepare("UPDATE pipeline_runs SET status = 'succeeded' WHERE provider = 'azure'").run();
  const r2 = gov.governanceFor(db, user.id, s).gate.results.find((x) => x.key === "pipeline-passed")!;
  assert.equal(r2.outcome, "action");
  assert.match(r2.detail, /1 pipeline is still running/);
  db.prepare("UPDATE pipeline_runs SET status = 'succeeded' WHERE provider = 'gitlab'").run();
  assert.equal(gov.governanceFor(db, user.id, s).gate.results.find((x) => x.key === "pipeline-passed")!.outcome, "pass");
});

test("with no run found, the policy fails only when a run is required", () => {
  const def = POLICIES.find((p) => p.key === "pipeline-passed")!;
  const ctx = { assessment: release().assessment, kind: "release" as const, pipelines: { runs: 0, passed: 0, failed: 0, running: 0 } };
  assert.equal(def.evaluate(ctx, { requireRun: 1 }).status, "fail");
  assert.equal(def.evaluate(ctx, { requireRun: 0 }).status, "na");
  assert.equal(def.evaluate({ ...ctx, pipelines: undefined }, { requireRun: 1 }).status, "na", "PR Action: not tracked");
});

test("methodology: DevOps, trunk-based and TDD expect a green pipeline; presets switch the policy on", () => {
  const s = release().assessment.signals;
  const devops = evaluateConformance("devops", { kind: "release", signals: s, pipelines: { runs: 3, passed: 3, failed: 0, running: 0 } })!;
  assert.equal(devops.results.find((r) => r.id === "pipeline")!.status, "met");
  assert.equal(evaluateConformance("trunk", { kind: "release", signals: s, pipelines: { runs: 2, passed: 1, failed: 1, running: 0 } })!.results.find((r) => r.id === "pipeline")!.status, "missed");
  assert.equal(evaluateConformance("tdd", { kind: "release", signals: s, pipelines: { runs: 2, passed: 1, failed: 0, running: 1 } })!.results.find((r) => r.id === "pipeline")!.status, "partial");
  assert.equal(evaluateConformance("devops", { kind: "release", signals: s })!.results.find((r) => r.id === "pipeline")!.status, "na");
  assert.equal(evaluateConformance("kanban", { kind: "release", signals: s })!.results.some((r) => r.id === "pipeline"), false);
  for (const [id, mode] of [["devops", "block"], ["trunk", "block"], ["tdd", "block"], ["waterfall", "block"], ["scrum", "warn"]] as const) {
    assert.equal(METHODOLOGY_BY_ID.get(id)!.preset.find((p) => p.key === "pipeline-passed")?.mode, mode, id);
  }
});

test("a sync never fails because a CI tool does: the error is recorded on the connector", async () => {
  awsDenied = true;
  db.prepare("UPDATE pipeline_connectors SET last_sync_at = NULL").run();
  const s = await live.syncRepository(repo.id, { reason: "webhook" }, db);
  assert.equal(s.status, "succeeded", s.error);
  const aws = pl.listPipelineConnectors(db, user.id).find((c) => c.provider === "aws")!;
  assert.match(aws.lastError!, /AWS denied ListPipelines: attach the read-only policy/);
  assert.equal(pl.listPipelineConnectors(db, user.id).find((c) => c.provider === "gitlab")!.lastError, null);
  assert.equal(pl.changePipelines(db, user.id, release()).runs.filter((r) => r.provider === "aws").length, 3, "cached runs are kept");
  awsDenied = false;
});

test("a new GitHub Actions result replaces the old one for the same run", async () => {
  ciStatus = "failure";
  db.prepare("DELETE FROM pipeline_runs WHERE provider = 'github'").run();
  await pl.refreshPipelines(db, user.id, { github: { client: (await live.clientForUser(db, user.id))!, repoFullName: "contoso/payments" } });
  const ci = pl.changePipelines(db, user.id, release()).runs.find((r) => r.pipeline === "CI")!;
  assert.equal(ci.status, "failed");
  assert.equal(ci.stages[1].status, "failed");
  ciStatus = "success";
});

test("removing a connector drops its credentials and cached runs", () => {
  pl.removePipelineConnector(db, user.id, "sofia", "jenkins");
  assert.equal(pl.listPipelineConnectors(db, user.id).some((c) => c.provider === "jenkins"), false);
  assert.equal(pl.changePipelines(db, user.id, release()).runs.some((r) => r.provider === "jenkins"), false);
  assert.throws(() => pl.removePipelineConnector(db, user.id, "sofia", "jenkins"), /not found/);
});

// ------------------------------------------------------------------ demo
test("demo releases show runs from every tool, deterministically; failing tests fail the pipeline", () => {
  const tools = new Set<string>();
  for (const r of demoReleases) {
    const a = demoPipelines(r);
    assert.deepEqual(a, demoPipelines(r), r.id);
    assert.ok(a.runs.length > 0, r.id);
    a.tools.forEach((t) => tools.add(t));
    if (r.signals.failingTests > 0) assert.ok(a.failed > 0, `${r.id} has failing tests`);
    if (r.status === "Deployed") assert.ok(a.deployedTo.includes("production"), r.id);
  }
  for (const t of ["GitHub Actions", "AWS CodePipeline", "AWS CodeBuild", "Azure Pipelines", "Jenkins", "GitLab CI"]) assert.ok(tools.has(t), t);
});

test("preset settings read as plain English", async () => {
  const { describeParams } = await import("../lib/governance/policies");
  assert.equal(describeParams("pipeline-passed", { requireRun: 1 }), "a run is required");
  assert.equal(describeParams("max-risk", { max: 60 }), "maximum risk score 60/100");
  assert.equal(describeParams("deploy-window", undefined), "");
});
