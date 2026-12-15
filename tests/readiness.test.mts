// Release readiness per sprint / fix version (Jira) and iteration (Azure DevOps): parsing the trackers'
// planning fields, the pure verdict, and the live view built from a simulated GitHub, Jira and Azure DevOps.
// In-memory SQLite, no network. Run with: npm test
import assert from "node:assert/strict";
import { mock, test } from "node:test";

// The fixtures' sprints run in December 2026 and planning dates are read against today, so the clock is
// fixed (Date only; timers run normally). Without this the suite started failing once the sprints ended.
mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-09T10:00:00Z") });

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const pp = await import("../lib/workitems/planParse");
const { assessReadiness } = await import("../lib/readiness/compute");
type T = typeof import("../lib/readiness/types");
type PlanItem = import("../lib/readiness/types").PlanItem;
type ChangeLink = import("../lib/readiness/types").ChangeLink;
type PlanSummary = import("../lib/readiness/types").PlanSummary;
void (null as unknown as T);

// ------------------------------------------------------------------ parsing (pure)
test("Jira fix versions and sprints (Cloud objects and Data Center strings) normalise to one shape", () => {
  const v = pp.jiraVersionPlan({ id: "10010", name: "2.4.0", released: false, startDate: "2026-11-20", releaseDate: "2026-12-20" }, "PAY", "https://acme.atlassian.net", "2026-12-09");
  assert.deepEqual(v, { planKey: "version:10010", kind: "version", name: "2.4.0", project: "PAY", state: "active", startDate: "2026-11-20", endDate: "2026-12-20", url: "https://acme.atlassian.net/projects/PAY/versions/10010" });
  assert.equal(pp.jiraVersionPlan({ id: 1, name: "old", released: true }, null, "x", "2026-12-09")!.state, "closed");
  assert.equal(pp.jiraVersionPlan({ id: 2, name: "next", startDate: "2027-01-05" }, null, "x", "2026-12-09")!.state, "future");
  assert.equal(pp.jiraVersionPlan({ id: "1; DROP", name: "x" }, null, "x", "2026-12-09"), null, "ids are numeric");

  const cloud = pp.jiraSprintPlan({ id: 37, name: "Sprint 37, payments", state: "active", startDate: "2026-12-01T09:00:00.000Z", endDate: "2026-12-12T17:00:00.000Z" }, "PAY", "2026-12-09");
  const dc = pp.jiraSprintPlan("com.atlassian.greenhopper.service.sprint.Sprint@1f2e[id=37,rapidViewId=4,state=ACTIVE,name=Sprint 37, payments,startDate=2026-12-01T09:00:00.000Z,endDate=2026-12-12T17:00:00.000Z,completeDate=<null>]", "PAY", "2026-12-09");
  assert.deepEqual(dc, cloud, "both forms give the same plan, commas in the name survive");
  assert.equal(cloud!.planKey, "sprint:37");
  assert.equal(cloud!.endDate, "2026-12-12");
  assert.equal(pp.jiraSprintPlan({ id: 9, name: "x", startDate: "2026-12-20" }, null, "2026-12-09")!.state, "future", "no state: from the dates");
  assert.equal(pp.jiraSprintPlan("garbage", null, "2026-12-09"), null);
  // Linear on hostile strings
  const t0 = Date.now();
  pp.jiraSprintPlan(`x[${"a=,".repeat(200_000)}]`, null, "2026-12-09");
  assert.ok(Date.now() - t0 < 1000);
});

test("Azure DevOps iterations: node paths map onto work item iteration paths, dates give the state", () => {
  const nodes = { path: "\\Payments\\Iteration", children: [{ path: "\\Payments\\Iteration\\Sprint 12", attributes: { startDate: "2026-12-01T00:00:00Z", finishDate: "2026-12-14T00:00:00Z" } }, { path: "\\Payments\\Iteration\\Release 3\\Sprint 13", attributes: { startDate: "2026-12-15T00:00:00Z", finishDate: "2026-12-28T00:00:00Z" } }] };
  const dates = pp.flattenIterations(nodes);
  assert.deepEqual(dates.get("Payments\\Sprint 12"), { startDate: "2026-12-01", endDate: "2026-12-14" });
  assert.ok(dates.has("Payments\\Release 3\\Sprint 13"));
  const p = pp.azureIterationPlan("Payments\\Release 3\\Sprint 13", dates.get("Payments\\Release 3\\Sprint 13"), "https://dev.azure.com/acme", "2026-12-09")!;
  assert.equal(p.planKey, "iteration:Payments\\Release 3\\Sprint 13");
  assert.equal(p.name, "Release 3 / Sprint 13");
  assert.equal(p.state, "future");
  assert.equal(p.project, "Payments");
  assert.equal(pp.azureIterationPlan("Payments", undefined, "x", "2026-12-09"), null, "the project root isn't a sprint");
  assert.equal(pp.stateFromDates("2026-12-01", "2026-12-08", "2026-12-09"), "closed");
  assert.equal(pp.wiqlString("O'Brien\\Sprint"), "'O''Brien\\Sprint'");
});

// ------------------------------------------------------------------ verdict (pure)
const P = (o: Partial<PlanSummary> = {}): PlanSummary => ({ id: "jira:sprint:1", tracker: "jira", kind: "sprint", name: "Sprint 1", project: "PAY", state: "active", startDate: "2026-12-01", endDate: "2026-12-12", url: null, items: 0, membersFetchedAt: null, ...o });
const C = (o: Partial<ChangeLink> = {}): ChangeLink => ({ type: "pr", label: "PR #1", title: "t", repository: "contoso/payments", href: "/releases/pr-1-1", state: "open", riskScore: 20, riskLevel: "Low", decision: "Approve", gate: "Compliant", pendingApprovals: 0, testsFailed: 0, release: null, ...o });
const I = (key: string, cat: PlanItem["statusCategory"], changes: ChangeLink[] = [], level: PlanItem["level"] = "story"): PlanItem => ({ key, label: key, title: key, type: "Story", level, status: cat, statusCategory: cat, url: "#", changes });

test("verdict: ready, at risk, not ready, done, no items", () => {
  const ready = assessReadiness({ plan: P(), items: [I("A-1", "done", [C()]), I("A-2", "doing", [C({ href: "/x" })])], today: "2026-12-05" });
  assert.equal(ready.verdict, "Ready");
  assert.equal(ready.progress.pct, 50);
  assert.equal(ready.daysLeft, 7);
  assert.ok(ready.reasons.every((r) => r.severity === "note"));

  const pending = assessReadiness({ plan: P(), items: [I("A-1", "doing", [C({ pendingApprovals: 2, gate: "Needs action" })])], today: "2026-12-05" });
  assert.equal(pending.verdict, "At risk");
  assert.match(pending.reasons.map((r) => r.text).join(" "), /2 approvals still pending/);
  assert.equal(pending.code.pendingApprovals, 2);

  const late = assessReadiness({ plan: P(), items: [I("A-1", "doing", [C()])], today: "2026-12-11" });
  assert.equal(late.verdict, "At risk", "open work with a day to go");

  const blocked = assessReadiness({ plan: P(), items: [I("A-1", "doing", [C({ gate: "Blocked", label: "PR #9" })]), I("A-2", "done")], today: "2026-12-05" });
  assert.equal(blocked.verdict, "Not ready");
  assert.deepEqual(blocked.reasons[0].refs, ["PR #9"]);

  const failing = assessReadiness({ plan: P(), items: [I("A-1", "doing", [C({ testsFailed: 3 })])], today: "2026-12-05" });
  assert.equal(failing.verdict, "Not ready");
  assert.match(failing.reasons[0].text, /Failing tests/);

  const overdue = assessReadiness({ plan: P(), items: [I("A-1", "todo")], today: "2026-12-15" });
  assert.equal(overdue.verdict, "Not ready");
  assert.match(overdue.reasons[0].text, /passed 3 days ago/);

  // a shared pull request counts once
  const shared = C({ riskScore: 70, riskLevel: "High", label: "PR #4", href: "/p4" });
  const s = assessReadiness({ plan: P({ kind: "version" }), items: [I("A-1", "doing", [shared]), I("A-2", "doing", [shared])], today: "2026-12-05" });
  assert.equal(s.code.openChanges, 1);
  assert.equal(s.code.highRisk, 1);
  assert.equal(s.highestRisk?.label, "PR #4");
  assert.equal(s.verdict, "At risk");

  assert.equal(assessReadiness({ plan: P({ state: "closed" }), items: [I("A-1", "done")], today: "2026-12-20" }).verdict, "Done");
  assert.equal(assessReadiness({ plan: P(), items: [], today: "2026-12-05" }).verdict, "No items");
  const noCode = assessReadiness({ plan: P(), items: [I("A-1", "done"), I("A-2", "done", [], "epic")], today: "2026-12-05" });
  assert.equal(noCode.code.doneWithoutCode, 1, "epics aren't expected to have their own pull requests");
});

test("demo readiness covers every verdict the screen shows", async () => {
  const { DEMO_PLANS, demoReadiness } = await import("../lib/readiness/demo");
  const verdicts = DEMO_PLANS.map((p) => demoReadiness(p.id).verdict);
  assert.deepEqual(verdicts, ["At risk", "Not ready", "Ready", "Done"]);
  assert.equal(demoReadiness("nope").plan.id, DEMO_PLANS[0].id);
});

// ------------------------------------------------------------------ fake GitHub + Jira + Azure DevOps
const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pull = (num: number, title: string, body: string, o: Partial<{ state: string; merged_at: string | null; labels: string[] }> = {}) => ({
  id: 7000 + num, number: num, title, body, state: o.state ?? "open", draft: false, user: { login: "maya" },
  head: { ref: `feat/${num}`, sha: `head${num}` }, base: { ref: "main" }, merge_commit_sha: null, labels: (o.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/contoso/payments/pull/${num}`,
  created_at: iso("2026-11-15T09:00:00"), updated_at: iso("2026-12-02T10:00:00"), closed_at: o.merged_at ?? null, merged_at: o.merged_at ?? null,
});
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v2.4.0", name: "v2.4.0", body: "Settlement retries and reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  commits: [commit("c5", "Payments dashboard (#5)", iso("2026-11-25T10:00:00")), commit("a1", "PAY-4: settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [
    pull(3, "PAY-4: settlement retries", "Implements the retry sub-task with tests.", { state: "closed", merged_at: iso("2026-11-18T10:00:00") }),
    pull(5, "Payments dashboard", "Delivers AB#101. Screenshots attached.", { state: "closed", merged_at: iso("2026-11-25T10:00:00") }),
    pull(7, "PAY-7: rotate session signing keys and migrate the sessions table", "Security change with a migration. Rollout behind a feature flag.", { labels: ["security"] }),
    pull(8, "Unrelated tidy-up", "No ticket.", {}),
  ],
  prCommits: new Map([
    [7, [commit("b1", "PAY-7: rotate session signing keys", iso("2026-12-02T09:30:00"))]],
    [8, [commit("b8", "tidy", iso("2026-12-02T09:40:00"))]],
  ]),
};
const SPRINT_CF = "customfield_10020";
const sprintObj = { id: 37, name: "Sprint 37, payments", state: "active", startDate: "2026-12-01T09:00:00.000Z", endDate: "2026-12-12T17:00:00.000Z" };
const sprintStr = "com.atlassian.greenhopper.service.sprint.Sprint@1f2e[id=37,rapidViewId=4,state=ACTIVE,name=Sprint 37, payments,startDate=2026-12-01T09:00:00.000Z,endDate=2026-12-12T17:00:00.000Z]";
const v240 = { id: "10010", name: "2.4.0", released: false, releaseDate: "2026-12-20" };
const issue = (key: string, summary: string, type: string, status: [string, string], extra: Record<string, unknown> = {}) => ({ key, fields: { summary, issuetype: { name: type }, status: { name: status[0], statusCategory: { key: status[1] } }, project: { key: "PAY" }, fixVersions: [], ...extra } });
const jira: Record<string, ReturnType<typeof issue>> = {
  "PAY-3": issue("PAY-3", "Settlement retries", "Story", ["Done", "done"], { fixVersions: [v240], [SPRINT_CF]: [sprintObj] }),
  "PAY-4": issue("PAY-4", "Retry failed settlements", "Sub-task", ["Done", "done"], { parent: { key: "PAY-3" } }),
  "PAY-7": issue("PAY-7", "Rotate session signing keys", "Story", ["In Review", "indeterminate"], { fixVersions: [v240], [SPRINT_CF]: [sprintStr] }),
  "PAY-9": issue("PAY-9", "Settlement report export", "Story", ["To Do", "new"], { [SPRINT_CF]: [sprintObj] }),
};
const azure: Record<string, unknown> = {
  "101": { id: 101, fields: { "System.WorkItemType": "Task", "System.Title": "Build dashboard UI", "System.State": "Closed", "System.TeamProject": "Payments", "System.IterationPath": "Payments\\Sprint 12" }, relations: [] },
  "102": { id: 102, fields: { "System.WorkItemType": "Bug", "System.Title": "Rounding in totals", "System.State": "New", "System.TeamProject": "Payments", "System.IterationPath": "Payments\\Sprint 12" }, relations: [] },
};
const calls: { method: string; url: string; body?: string }[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url.host === "acme.atlassian.net" || url.host === "dev.azure.com") calls.push({ method, url: url.href, body: typeof init?.body === "string" ? init.body : undefined });
  let m: RegExpMatchArray | null;
  if (url.host === "acme.atlassian.net") {
    if (path === "/rest/api/3/field") return ok([{ id: "summary" }, { id: SPRINT_CF, schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } }]);
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/))) return jira[m[1]] ? ok(jira[m[1]]) : ok({}, 404);
    if (path === "/rest/api/3/project/PAY/versions") return ok([v240, { id: "10005", name: "2.3.0", released: true, releaseDate: "2026-09-01" }, { id: "10011", name: "2.5.0", released: false, startDate: "2027-01-05" }]);
    if (path === "/rest/api/3/search/jql") {
      const jql = url.searchParams.get("jql") ?? "";
      const keys = jql.startsWith("sprint = 37") ? ["PAY-3", "PAY-7", "PAY-9"] : jql.startsWith("fixVersion = 10010") ? ["PAY-3", "PAY-7"] : [];
      return ok({ issues: keys.map((k) => jira[k]), isLast: true });
    }
    return ok({}, 404);
  }
  if (url.host === "dev.azure.com") {
    if (path === "/acme/_apis/wit/workitems") return ok({ value: (url.searchParams.get("ids") ?? "").split(",").map((id) => azure[id] ?? null) });
    if (path === "/acme/Payments/_apis/wit/classificationnodes/Iterations") return ok({ path: "\\Payments\\Iteration", children: [{ path: "\\Payments\\Iteration\\Sprint 12", attributes: { startDate: "2026-12-01T00:00:00Z", finishDate: "2026-12-14T00:00:00Z" } }] });
    if (path === "/acme/Payments/_apis/wit/wiql" && method === "POST") return ok({ workItems: [{ id: 101 }, { id: 102 }] });
    return ok({}, 404);
  }
  const page = url.searchParams.get("page");
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)\/commits$/))) return ok(page ? [] : gh.prCommits.get(Number(m[1])) ?? []);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)$/))) return ok(gh.pulls.find((p) => p.number === Number(m![1])));
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const con = await import("../lib/workitems/connectors");
const links = await import("../lib/workitems/links");
const gov = await import("../lib/governance/store");
const rd = await import("../lib/readiness");
const { SCOPED_TABLES: PRIVACY_SCOPE } = await import("../lib/privacy/scope");

const db = getDb();
const NOW = new Date("2026-12-09T10:00:00Z");
const user = q.upsertUser(db, { id: 61, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 62, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, { id: 4343, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

test("setup: import and score, then connect Jira and Azure DevOps", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  assert.ok(db.prepare("SELECT 1 FROM pr_assessments WHERE repository_id = ? AND number = 7").get(repo.id), "open PR scored");
  con.saveConnector(db, user.id, "sofia", { kind: "jira", baseUrl: "https://acme.atlassian.net", username: "sofia@contoso.com", token: "jira-token", projects: ["PAY"] });
  con.saveConnector(db, user.id, "sofia", { kind: "azure", baseUrl: "https://dev.azure.com/acme", token: "ado-pat" });
  con.clearPlanCaches();
});

test("fetching referenced items records their sprint, fix version and iteration", async () => {
  calls.length = 0;
  const r = await con.refreshWorkItems(db, user.id, links.recentRepoRefs(db, user.id, repo.id));
  assert.deepEqual(r.errors, []);
  assert.ok(calls.some((c) => c.url.includes(`fields=summary,issuetype,status,parent,fixVersions,project,${SPRINT_CF}`)), "asks for the sprint field it found");
  const plans = rd.listPlans(db, user.id);
  assert.deepEqual(plans.map((p) => [p.id, p.name, p.state, p.items]), [
    ["jira:sprint:37", "Sprint 37, payments", "active", 2],
    ["azure:iteration:Payments\\Sprint 12", "Sprint 12", "active", 1],
    ["jira:version:10010", "2.4.0", "active", 2],
  ]);
  assert.equal(plans[1].endDate, "2026-12-14", "iteration dates from the project's iteration nodes");
  assert.deepEqual(rd.listPlans(db, other.id), [], "scoped to the workspace");
});

test("readiness links items to the pull requests that reference them or their sub-items", () => {
  const r = rd.readinessFor(db, user.id, "jira:sprint:37", { now: NOW })!;
  assert.deepEqual(r.items.map((i) => [i.key, i.statusCategory, i.changes.map((c) => `${c.label} ${c.state}`)]), [
    ["PAY-7", "doing", ["PR #7 open"]],
    ["PAY-3", "done", ["PR #3 released"]],
  ]);
  const pay3 = r.items.find((i) => i.key === "PAY-3")!;
  assert.deepEqual(pay3.changes[0].release, { label: "v2.4.0", href: `/releases/live-${(db.prepare("SELECT id FROM releases WHERE tag_name = 'v2.4.0'").get() as { id: number }).id}` }, "PAY-4 (a sub-task of PAY-3) shipped in v2.4.0");
  // The open PR carries its real risk, gate and approvals.
  const subject = gov.listSubjects(db, user.id).find((s) => s.type === "pr" && s.ref === 7)!;
  const g = gov.governanceFor(db, user.id, subject);
  const pr7 = r.items[0].changes[0];
  assert.equal(pr7.href, `/releases/pr-${repo.id}-7`);
  assert.equal(pr7.riskScore, subject.assessment.risk.score);
  assert.equal(pr7.gate, g.gate.status);
  assert.equal(pr7.pendingApprovals, g.current.filter((a) => a.status === "pending").length);
  assert.equal(r.daysLeft, 3);
  assert.equal(r.verdict, g.gate.status === "Blocked" ? "Not ready" : pr7.pendingApprovals || g.gate.status === "Needs action" || /High|Critical/.test(pr7.riskLevel ?? "") ? "At risk" : "Ready");
  assert.equal(rd.readinessFor(db, other.id, "jira:sprint:37"), null, "another workspace can't read it");
  assert.equal(rd.readinessFor(db, user.id, "jira:sprint:999"), null);
});

test("approving the open change clears the pending approvals in the readiness view", () => {
  gov.syncApprovals(db, user.id);
  const before = rd.readinessFor(db, user.id, "jira:sprint:37", { now: NOW })!;
  for (const a of gov.approvalsForSubject(db, user.id, "pr", repo.id, 7).filter((x) => x.status === "pending")) gov.decideApproval(db, user.id, "sofia", a.id, "approved", "Checked the rollout plan");
  const after = rd.readinessFor(db, user.id, "jira:sprint:37", { now: NOW })!;
  assert.equal(after.code.pendingApprovals, 0);
  assert.ok(!after.reasons.some((x) => /approval/.test(x.text)));
  assert.ok(before.code.pendingApprovals >= after.code.pendingApprovals);
});

test("refreshing a sprint lists every item in it from Jira, including ones no pull request mentions", async () => {
  calls.length = 0;
  const r = await rd.refreshPlan(db, user.id, "jira:sprint:37");
  assert.equal(r.items, 3);
  const search = calls.find((c) => c.url.includes("/search/jql"))!;
  assert.equal(new URL(search.url).searchParams.get("jql"), "sprint = 37 ORDER BY key");
  const view = rd.readinessFor(db, user.id, "jira:sprint:37", { now: NOW })!;
  assert.deepEqual(view.items.map((i) => i.key), ["PAY-9", "PAY-7", "PAY-3"], "to do first");
  assert.ok(view.plan.membersFetchedAt);
  assert.equal(view.progress.total, 3);
  assert.match(view.reasons.map((x) => x.text).join(" "), /2 items not done yet \(1 in progress, 1 to do\)/);
});

test("a fix version picks up the release named after it", async () => {
  await rd.refreshPlan(db, user.id, "jira:version:10010");
  const v = rd.readinessFor(db, user.id, "jira:version:10010", { now: NOW })!;
  assert.deepEqual(v.items.map((i) => i.key).sort(), ["PAY-3", "PAY-7"]);
  assert.deepEqual(v.releases.map((r) => r.label), ["v2.4.0"], "shipped PR #3 and named 2.4.0: listed once");
  assert.equal(v.daysLeft, 11);
});

test("an Azure DevOps iteration is listed with WIQL; merged but unreleased work shows as merged", async () => {
  calls.length = 0;
  const r = await rd.refreshPlan(db, user.id, "azure:iteration:Payments\\Sprint 12");
  assert.equal(r.items, 2);
  const wiql = calls.find((c) => c.url.includes("/_apis/wit/wiql"))!;
  assert.equal(wiql.method, "POST");
  assert.match(JSON.parse(wiql.body!).query, /\[System.IterationPath\] = 'Payments\\Sprint 12'/);
  const v = rd.readinessFor(db, user.id, "azure:iteration:Payments\\Sprint 12", { now: NOW })!;
  assert.deepEqual(v.items.map((i) => [i.label, i.changes.map((c) => `${c.label} ${c.state}`)]), [["AB#102", []], ["AB#101", ["PR #5 merged"]]]);
  assert.equal(v.code.merged, 1);
  assert.match(v.reasons.map((x) => x.text).join(" "), /1 change merged and waiting for a release/);
});

test("plan discovery lists each project's versions (recent and upcoming) without failing on errors", async () => {
  const d = await rd.discoverPlans(db, user.id, NOW);
  assert.deepEqual(d.errors, []);
  const ids = rd.listPlans(db, user.id).map((p) => p.id);
  assert.ok(ids.includes("jira:version:10011"), "upcoming 2.5.0");
  assert.ok(!ids.includes("jira:version:10005"), "long-released 2.3.0 is left out");
  assert.equal(rd.listPlans(db, user.id).find((p) => p.id === "jira:version:10011")!.state, "future");
});

test("a sync refreshes the active plans' items in the background", async () => {
  db.prepare("UPDATE work_item_plans SET members_fetched_at = NULL").run();
  rd.resetPlanDiscovery();
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  const fetched = db.prepare("SELECT plan_key FROM work_item_plans WHERE members_fetched_at IS NOT NULL ORDER BY plan_key").all() as { plan_key: string }[];
  assert.ok(fetched.some((p) => p.plan_key === "sprint:37"));
  assert.ok(fetched.some((p) => p.plan_key === "iteration:Payments\\Sprint 12"));
});

test("plan ids are validated; the new tables are covered by data export and deletion", () => {
  assert.deepEqual(rd.parsePlanId("jira:version:10010"), { tracker: "jira", planKey: "version:10010" });
  assert.equal(rd.parsePlanId("gitlab:milestone:1"), null);
  assert.equal(rd.parsePlanId(42), null);
  const tables = PRIVACY_SCOPE.map((t: { table: string }) => t.table);
  assert.ok(tables.includes("work_item_plans") && tables.includes("work_item_plan_members"));
});
