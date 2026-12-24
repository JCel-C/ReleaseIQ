// Deployment protection: GitHub environments wait for Release Steward through the GitHub App's custom deployment
// protection rule. The pure decision, matching a deployment to an assessed change, answering GitHub on the
// callback URL, waiting for approvals and re-checking after them, time-outs, and the webhook.
// Simulated GitHub; in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://releaseiq.example.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
process.env.GITHUB_APP_ID = "424242";
process.env.GITHUB_APP_SLUG = "releaseiq-test";
process.env.GITHUB_APP_PRIVATE_KEY = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" }) as string).toString("base64");

const dd = await import("../lib/deployments/decide");

// ------------------------------------------------------------------ the decision (pure)
const ON: import("../lib/deployments/decide").ProtectionSettings = { enabled: true, environments: ["production"], unknownChanges: "reject", maxWaitHours: 24 };
const change = (o: Partial<import("../lib/deployments/decide").MatchedChange> = {}): import("../lib/deployments/decide").MatchedChange => ({
  label: "v2.4.0", repository: "contoso/payments", url: "https://releaseiq.example.com/releases/live-2", gate: "Compliant", riskScore: 31, riskLevel: "Medium", recommendation: "Approve with conditions", blocking: [], actions: [], pendingRoles: [], ...o,
});

test("decision: approve a compliant change, reject a blocked one, wait for approvals, then time out", () => {
  const ok = dd.decideDeployment({ settings: ON, environment: "production", change: change(), waitedMinutes: 0 });
  assert.equal(ok.state, "approved");
  assert.match(ok.comment, /^Steward approved: v2.4.0 in contoso\/payments: risk 31\/100 \(Medium\)/);
  assert.match(ok.comment, /releases\/live-2$/);

  const blocked = dd.decideDeployment({ settings: ON, environment: "Production", change: change({ gate: "Blocked", blocking: ["Risk threshold", "Separation of duties"] }), waitedMinutes: 0 });
  assert.equal(blocked.state, "rejected", "environment names match case-insensitively");
  assert.match(blocked.comment, /Blocked by Risk threshold, Separation of duties/);

  const waiting = dd.decideDeployment({ settings: ON, environment: "production", change: change({ gate: "Needs action", pendingRoles: ["Security", "Change Advisory Board"] }), waitedMinutes: 30 });
  assert.equal(waiting.state, "waiting");
  assert.match(waiting.comment, /approval from Security, Change Advisory Board/);

  const late = dd.decideDeployment({ settings: ON, environment: "production", change: change({ gate: "Needs action", pendingRoles: ["Security"] }), waitedMinutes: 24 * 60 });
  assert.equal(late.state, "rejected");
  assert.match(late.comment, /after waiting 24 hours.*Security approval/);

  const long = dd.decideDeployment({ settings: ON, environment: "production", change: change({ gate: "Blocked", blocking: Array.from({ length: 40 }, (_, i) => `A very long policy name number ${i}`) , url: "x".repeat(2000) }), waitedMinutes: 0 });
  assert.ok(long.comment.length <= 1024, "fits GitHub's comment limit");
});

test("decision: off, unprotected environments and commits Release Steward can't match", () => {
  assert.equal(dd.decideDeployment({ settings: { ...ON, enabled: false }, environment: "production", change: change({ gate: "Blocked" }), waitedMinutes: 0 }).state, "approved", "turned off: Release Steward doesn't hold deployments");
  assert.match(dd.decideDeployment({ settings: ON, environment: "staging", change: null, waitedMinutes: 0 }).comment, /doesn't decide for the "staging" environment/);
  assert.equal(dd.decideDeployment({ settings: { ...ON, environments: [] }, environment: "staging", change: change(), waitedMinutes: 0 }).state, "approved", "empty list = every environment");
  assert.equal(dd.decideDeployment({ settings: ON, environment: "production", change: null, waitedMinutes: 2 }).state, "waiting", "give a sync a chance");
  assert.equal(dd.decideDeployment({ settings: ON, environment: "production", change: null, waitedMinutes: dd.UNKNOWN_GRACE_MINUTES }).state, "rejected");
  assert.equal(dd.decideDeployment({ settings: { ...ON, unknownChanges: "approve" }, environment: "production", change: null, waitedMinutes: 60 }).state, "approved");
});

test("callback URLs must be GitHub's, for the same repository; settings are validated", () => {
  assert.equal(dd.parseCallbackUrl("https://api.github.com/repos/contoso/payments/actions/runs/9001/deployment_protection_rule", "Contoso/Payments"), 9001);
  assert.equal(dd.parseCallbackUrl("https://api.github.com/repos/contoso/ledger/actions/runs/9001/deployment_protection_rule", "contoso/payments"), null, "another repository");
  assert.equal(dd.parseCallbackUrl("https://evil.example.com/repos/contoso/payments/actions/runs/9001/deployment_protection_rule", "contoso/payments"), null);
  assert.equal(dd.parseCallbackUrl("http://api.github.com/repos/contoso/payments/actions/runs/9001/deployment_protection_rule", "contoso/payments"), null);
  assert.equal(dd.parseCallbackUrl(42, "contoso/payments"), null);
  assert.equal(dd.parseCallbackUrl("https://api.github.com/repos/../payments/actions/runs/1/deployment_protection_rule", "../payments"), null, "no dot segments");
  assert.equal(dd.callbackTarget("https://api.github.com/repos/contoso/payments/actions/runs/9001/deployment_protection_rule"), "https://api.github.com/repos/contoso/payments/actions/runs/9001/deployment_protection_rule");
  assert.equal(dd.callbackTarget("https://api.github.com.evil.example/repos/contoso/payments/actions/runs/9001/deployment_protection_rule"), null);
  assert.equal(dd.callbackTarget("https://api.github.com/repos/contoso/payments/actions/runs/9001/deployment_protection_rule?x=1"), null);
  assert.equal(typeof dd.parseSettings({ maxWaitHours: 721 }, dd.DEFAULT_PROTECTION), "string");
  assert.equal(typeof dd.parseSettings({ environments: ["prod;rm -rf"] }, dd.DEFAULT_PROTECTION), "string");
  assert.equal(typeof dd.parseSettings({ unknownChanges: "maybe" }, dd.DEFAULT_PROTECTION), "string");
  assert.deepEqual(dd.parseSettings({ enabled: true, environments: [" production ", "production", "staging"], maxWaitHours: 48 }, dd.DEFAULT_PROTECTION), { enabled: true, environments: ["production", "staging"], unknownChanges: "reject", maxWaitHours: 48 });
});

// ------------------------------------------------------------------ fake GitHub
// Fixture dates are written as of early December 2026 and shifted so that the
// latest one is a day ago: releases stay inside the recent-release window.
const SHIFT_MS = Date.now() - Date.parse("2026-12-03T10:00:00Z");
const iso = (d: string) => new Date(Date.parse(`${d}Z`) + SHIFT_MS).toISOString();
const sha = (s: string) => s.padStart(40, "0");
const commit = (s: string, message: string, date: string) => ({ sha: sha(s), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pull = (num: number, title: string, o: Partial<{ state: string; merged_at: string | null; labels: string[]; head: string; merge: string | null }> = {}) => ({
  id: 8000 + num, number: num, title, body: "Implements the change with tests. Rollout behind a feature flag.", state: o.state ?? "open", draft: false, user: { login: "maya" },
  head: { ref: `feat/${num}`, sha: o.head ?? sha(`h${num}`) }, base: { ref: "main" }, merge_commit_sha: o.merge ?? null, labels: (o.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/contoso/payments/pull/${num}`,
  created_at: iso("2026-11-15T09:00:00"), updated_at: iso("2026-12-02T10:00:00"), closed_at: o.merged_at ?? null, merged_at: o.merged_at ?? null,
});
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v2.4.0", name: "v2.4.0", body: "Settlement retries and reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  commits: [commit("c5", "Docs tidy (#5)", iso("2026-11-25T10:00:00")), commit("a1", "feat(payments): settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [
    pull(3, "feat(payments): settlement retries", { state: "closed", merged_at: iso("2026-11-18T10:00:00"), merge: sha("a1") }),
    pull(5, "Docs tidy", { state: "closed", merged_at: iso("2026-11-25T10:00:00"), merge: sha("c5") }),
    pull(7, "feat(auth): rotate session signing keys and migrate the sessions table", { labels: ["security"], head: sha("b7") }),
  ],
  prCommits: new Map([[7, [commit("b7", "feat(auth): rotate session signing keys", iso("2026-12-02T09:30:00"))]], [5, [commit("c5", "Docs tidy", iso("2026-11-25T10:00:00"))]], [3, [commit("a1", "settlement retries", iso("2026-11-18T10:00:00"))]]]),
};
const answers: { runId: number; auth: string; body: { environment_name: string; state: string; comment: string } }[] = [];
let callbackStatus = 204;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  let m: RegExpMatchArray | null;
  if (method === "POST" && (m = path.match(/^\/app\/installations\/(\d+)\/access_tokens$/))) return ok({ token: `ghs_inst_${m[1]}`, expires_at: new Date(Date.now() + 3600_000).toISOString() }, 201);
  if (method === "POST" && (m = path.match(/^\/repos\/contoso\/payments\/actions\/runs\/(\d+)\/deployment_protection_rule$/))) {
    if (callbackStatus !== 204) return ok({ message: callbackStatus === 422 ? "No pending deployment requests to approve or reject" : "Server Error" }, callbackStatus);
    answers.push({ runId: Number(m[1]), auth: new Headers(init?.headers).get("authorization") ?? "", body: JSON.parse(String(init?.body)) });
    return ok(null, 204);
  }
  const page = url.searchParams.get("page");
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)\/commits$/))) return ok(page ? [] : gh.prCommits.get(Number(m[1])) ?? []);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)$/))) return ok(gh.pulls.find((p) => p.number === Number(m![1])));
  if (method === "GET" && /\/actions\/runs$/.test(path)) return ok({ workflow_runs: [] });
  if (method === "GET" && /\/deployments$/.test(path)) return ok([]);
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const gov = await import("../lib/governance/store");
const app = await import("../lib/github/app");
const dep = await import("../lib/deployments");
const hooks = await import("../lib/live/webhooks");
const { listAudit, verifyAuditChain } = await import("../lib/governance/audit");
const { SCOPED_TABLES } = await import("../lib/privacy/scope");

const db = getDb();
const user = q.upsertUser(db, { id: 71, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 72, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, { id: 4545, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
app.saveInstallation(db, user.id, { id: 77, account: { login: "contoso", id: 1, type: "Organization" }, repository_selection: "all", suspended_at: null }, "sofia");

let run = 9000;
const event = (o: { sha?: string; ref?: string; env?: string; repoId?: number; fullName?: string; callback?: string } = {}) => {
  const runId = ++run;
  return {
    runId,
    body: {
      action: "requested",
      environment: o.env ?? "production",
      event: "push",
      deployment_callback_url: o.callback ?? `https://api.github.com/repos/${o.fullName ?? "contoso/payments"}/actions/runs/${runId}/deployment_protection_rule`,
      deployment: { id: runId * 10, sha: o.sha ?? sha("ffff"), ref: o.ref ?? "main" },
      repository: { id: o.repoId ?? 4545, full_name: o.fullName ?? "contoso/payments" },
      installation: { id: 77 },
    },
  };
};
const ask = async (o: Parameters<typeof event>[0] = {}, now = new Date()) => {
  const e = event(o);
  const r = await dep.handleProtectionRule(db, e.body, now);
  return { ...e, reviewId: r.reviewId!, ignored: r.ignored };
};
const row = (id: number) => db.prepare("SELECT * FROM deployment_reviews WHERE id = ?").get(id) as { status: string; subject_label: string | null; reason: string; response_error: string | null; attempts: number };
const lastAnswer = () => answers[answers.length - 1];

test("setup: import and score; protection is off by default", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  gov.syncApprovals(db, user.id);
  assert.deepEqual(dep.getProtection(db, user.id), { enabled: false, environments: [], unknownChanges: "reject", maxWaitHours: 24 });
});

test("while protection is off, a waiting deployment is approved straight away (with an installation token)", async () => {
  const a = await ask({ ref: "v2.4.0" });
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "approved");
  assert.equal(lastAnswer().runId, a.runId);
  assert.equal(lastAnswer().auth, "Bearer ghs_inst_77");
  assert.deepEqual([lastAnswer().body.environment_name, lastAnswer().body.state], ["production", "approved"]);
  assert.match(lastAnswer().body.comment, /turned off/);
});

test("settings: validated, audited, scoped to the workspace", () => {
  assert.throws(() => dep.saveProtection(db, user.id, "sofia", { maxWaitHours: 0 }), /between 1 and 720/);
  const s = dep.saveProtection(db, user.id, "sofia", { enabled: true, environments: ["production"], maxWaitHours: 24 });
  assert.equal(s.enabled, true);
  assert.match(listAudit(db, { userId: user.id, action: "deployments.settings" })[0].summary, /turned on; environments: production/);
  assert.equal(dep.getProtection(db, other.id).enabled, false);
});

test("a release tag whose gate passes is approved; the review names the release", async () => {
  // Approve everything v2.4.0 needs, so its gate is compliant.
  const rel = gov.listSubjects(db, user.id).find((s) => s.type === "release" && s.label === "v2.4.0")!;
  for (const r of gov.approvalsForSubject(db, user.id, "release", repo.id, rel.ref).filter((x) => x.status === "pending")) gov.decideApproval(db, user.id, "dana", r.id, "approved", "Reviewed");
  const g = gov.governanceFor(db, user.id, rel);
  const a = await ask({ ref: "refs/tags/v2.4.0", sha: sha("a1") });
  const status = await dep.reviewDeployment(db, a.reviewId);
  assert.equal(row(a.reviewId).subject_label, "v2.4.0");
  assert.equal(status, g.gate.status === "Compliant" ? "approved" : g.gate.status === "Blocked" ? "rejected" : "waiting");
  assert.equal(status, "approved"); assert.match(lastAnswer().body.comment, /^Steward approved: v2.4.0/);
});

test("an open pull request with pending approvals waits, then is approved once they're given", async () => {
  const pr = gov.listSubjects(db, user.id).find((s) => s.type === "pr" && s.ref === 7)!;
  const pending = gov.approvalsForSubject(db, user.id, "pr", repo.id, 7).filter((x) => x.status === "pending");
  assert.ok(pending.length > 0, "the security PR needs approvals");
  const before = answers.length;
  const a = await ask({ sha: sha("b7"), ref: "feat/7", env: "production" });
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "waiting");
  assert.equal(answers.length, before, "nothing sent to GitHub while waiting");
  assert.equal(row(a.reviewId).subject_label, "PR #7");
  assert.match(row(a.reviewId).reason, /^Waiting for approval from /);
  assert.equal(dep.listReviews(db, user.id, { subject: { type: "pr", repositoryId: repo.id, ref: 7 } })[0].status, "waiting", "shown on the PR's page");

  for (const r of pending) gov.decideApproval(db, user.id, "dana", r.id, "approved", "Checked");
  const g = gov.governanceFor(db, user.id, pr);
  const decided = await dep.reviewPending(db, user.id);
  const status = row(a.reviewId).status;
  assert.equal(status, g.gate.status === "Compliant" ? "approved" : g.gate.status === "Blocked" ? "rejected" : "waiting");
  assert.equal(status, "approved");
  {
    assert.equal(decided, 1);
    assert.equal(lastAnswer().runId, a.runId);
    assert.equal(lastAnswer().body.state, status);
  }
});

test("a blocked gate rejects the deployment and says why", async () => {
  // Make the risk threshold block everything above 10/100.
  gov.savePolicySetting(db, user.id, "sofia", "max-risk", "block", { max: 10 });
  const a = await ask({ sha: sha("b7"), ref: "feat/7" });
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "rejected");
  assert.equal(row(a.reviewId).subject_label, "PR #7");
  assert.equal(lastAnswer().body.state, "rejected");
  assert.match(lastAnswer().body.comment, /^Steward blocked this deployment: PR #7 .*Blocked by Risk within appetite/);
  gov.savePolicySetting(db, user.id, "sofia", "max-risk", "block", { max: 70 });
});

test("a merge commit of a PR Release Steward never saw open is treated as unknown", async () => {
  const a = await ask({ sha: sha("c5"), ref: "main" });
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "waiting");
  assert.equal(row(a.reviewId).subject_label, null);
});

test("a commit Release Steward hasn't seen waits for a sync, then follows the workspace setting", async () => {
  const t0 = new Date("2026-12-09T10:00:00Z");
  const a = await ask({ sha: sha("dead"), ref: "main" }, t0);
  assert.equal(await dep.reviewDeployment(db, a.reviewId, t0), "waiting");
  assert.match(row(a.reviewId).reason, /hasn't seen this commit yet/);
  assert.equal(await dep.reviewDeployment(db, a.reviewId, new Date(t0.getTime() + 11 * 60_000)), "rejected");
  assert.match(lastAnswer().body.comment, /couldn't match this commit/);
  dep.saveProtection(db, user.id, "sofia", { unknownChanges: "approve" });
  const b = await ask({ sha: sha("beef") }, t0);
  assert.equal(await dep.reviewDeployment(db, b.reviewId, new Date(t0.getTime() + 11 * 60_000)), "approved");
  dep.saveProtection(db, user.id, "sofia", { unknownChanges: "reject" });
});

test("environments outside the list are approved without holding them", async () => {
  const a = await ask({ env: "staging", sha: sha("b7") });
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "approved");
  assert.match(lastAnswer().body.comment, /doesn't decide for the "staging" environment/);
});

test("waiting too long rejects; the scheduler's sweep answers every workspace", async () => {
  dep.saveProtection(db, user.id, "sofia", { maxWaitHours: 1 });
  // A fresh change that needs approvals: re-open PR #7's request by resetting its approvals to pending.
  db.prepare("UPDATE approvals SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE repository_id = ? AND subject_type = 'pr' AND subject_ref = 7").run(repo.id);
  const t0 = new Date();
  const a = await ask({ sha: sha("b7") }, t0);
  const first = await dep.reviewDeployment(db, a.reviewId, t0);
  assert.equal(first, "waiting");
  {
    assert.ok((await dep.reviewAllPending(db, new Date(t0.getTime() + 61 * 60_000))) >= 1);
    assert.equal(row(a.reviewId).status, "rejected");
    assert.match(lastAnswer().body.comment, /after waiting 1 hours/);
  }
  dep.saveProtection(db, user.id, "sofia", { maxWaitHours: 24 });
});

test("GitHub errors: retried when temporary, closed when the run no longer waits", async () => {
  callbackStatus = 500;
  const a = await ask({ env: "staging" });
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "waiting");
  assert.equal(row(a.reviewId).attempts, 1);
  assert.match(row(a.reviewId).response_error!, /GitHub 500/);
  callbackStatus = 204;
  assert.equal(await dep.reviewDeployment(db, a.reviewId), "approved", "answered on the retry");
  callbackStatus = 422;
  const b = await ask({ env: "staging" });
  assert.equal(await dep.reviewDeployment(db, b.reviewId), "closed");
  assert.match(row(b.reviewId).response_error!, /No pending deployment requests/);
  callbackStatus = 204;
});

test("events are checked: repeats ignored, foreign callback URLs refused, unconnected repositories rejected", async () => {
  const e = event({ env: "staging" });
  assert.ok((await dep.handleProtectionRule(db, e.body)).reviewId);
  assert.equal((await dep.handleProtectionRule(db, e.body)).ignored, "already recorded");
  assert.equal((await dep.handleProtectionRule(db, { ...e.body, action: "completed" })).ignored, "action completed");
  const evil = event({ callback: "https://evil.example.com/repos/contoso/payments/actions/runs/1/deployment_protection_rule" });
  assert.equal((await dep.handleProtectionRule(db, evil.body)).ignored, "incomplete event");
  const before = answers.length;
  const stranger = event({ repoId: 999, fullName: "contoso/payments" });
  assert.equal((await dep.handleProtectionRule(db, stranger.body)).ignored, "repository not connected");
  assert.equal(answers.length, before + 1);
  assert.equal(lastAnswer().body.state, "rejected");
  assert.match(lastAnswer().body.comment, /isn't connected to a Release Steward workspace/);
});

test("the GitHub webhook accepts deployment_protection_rule (signed) and answers in the background", async () => {
  const { POST } = await import("../app/api/webhooks/github/route");
  const e = event({ env: "staging", sha: sha("b7") });
  const raw = JSON.stringify(e.body);
  const bad = await POST(new Request("https://releaseiq.example.com/api/webhooks/github", { method: "POST", body: raw, headers: { "x-github-event": "deployment_protection_rule", "x-hub-signature-256": "sha256=00" } }));
  assert.equal(bad.status, 401);
  const res = await POST(new Request("https://releaseiq.example.com/api/webhooks/github", { method: "POST", body: raw, headers: { "x-github-event": "deployment_protection_rule", "x-hub-signature-256": hooks.signPayload(raw) } }));
  assert.equal(res.status, 202);
  const { review } = (await res.json()) as { review: number };
  for (let i = 0; i < 50 && row(review).status === "waiting"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(row(review).status, "approved");
  assert.equal(lastAnswer().runId, e.runId);
});

test("everything is audited on an intact chain; the tables are in the privacy scope", () => {
  const actions = new Set(listAudit(db, { userId: user.id, action: "deployment" }).map((x) => x.action));
  for (const a of ["deployment.requested", "deployment.approved", "deployment.rejected", "deployment.closed"]) assert.ok(actions.has(a), a);
  assert.equal(verifyAuditChain(db).ok, true);
  const tables = SCOPED_TABLES.map((t) => t.table);
  assert.ok(tables.includes("deployment_protection") && tables.includes("deployment_reviews"));
  assert.deepEqual(dep.listReviews(db, other.id), [], "another workspace sees none");
});
