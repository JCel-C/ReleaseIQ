// Live ingestion + real-time tests (simulated GitHub API). Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const bus = await import("../lib/live/bus");
const live = await import("../lib/live/sync");
const views = await import("../lib/live/views");
const hooks = await import("../lib/live/webhooks");

// ------------------------------------------------------------------ fake GitHub
const iso = (d: string) => `${d}Z`;
const gh = {
  pulls: [] as Record<string, unknown>[],
  commits: [] as Record<string, unknown>[],
  releases: [] as Record<string, unknown>[],
  prCommits: new Map<number, Record<string, unknown>[]>(),
  hooks: [] as { id: number; config: { url: string }; events: string[]; active: boolean }[],
  calls: [] as string[],
};
const commit = (sha: string, message: string, date: string, login = "maya") => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: login, email: "", date }, committer: { date } }, author: { login }, parents: [{ sha: "p" }] });
const pull = (n: number, title: string, o: Partial<{ state: string; merged_at: string | null; updated_at: string; body: string; labels: string[] }> = {}) => ({
  id: 5000 + n, number: n, title, body: o.body ?? "Implements the change with tests. Rollout behind a feature flag.", state: o.state ?? "open", draft: false, user: { login: "maya" },
  head: { ref: `feat/${n}`, sha: `head${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: (o.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/contoso/payments/pull/${n}`,
  created_at: iso("2026-11-26T09:00:00"), updated_at: o.updated_at ?? iso("2026-11-26T10:00:00"), closed_at: null, merged_at: o.merged_at ?? null,
});

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  gh.calls.push(`${method} ${path}`);
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  let m;
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(url.searchParams.get("page") ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(url.searchParams.get("page") ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(url.searchParams.get("page") ? [] : gh.releases);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)$/))) {
    const p = gh.pulls.find((x) => x.number === Number(m![1]));
    return p ? ok(p) : ok({ message: "Not Found" }, 404);
  }
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)\/commits$/))) return ok(url.searchParams.get("page") ? [] : gh.prCommits.get(Number(m[1])) ?? []);
  if (method === "GET" && path === "/repos/contoso/payments/hooks") return ok(gh.hooks);
  if (method === "POST" && path === "/repos/contoso/payments/hooks") {
    const b = JSON.parse(String(init!.body));
    const h = { id: 77, config: { url: b.config.url }, events: b.events, active: true };
    gh.hooks.push(h);
    return ok(h, 201);
  }
  if (method === "PATCH" && path === "/repos/contoso/payments/hooks/77") {
    const b = JSON.parse(String(init!.body));
    gh.hooks[0].config.url = b.config.url;
    return ok(gh.hooks[0]);
  }
  return ok({ message: `Not Found: ${method} ${path}` }, 404);
}) as typeof fetch;

// ------------------------------------------------------------------ setup
const db = getDb();
const user = q.upsertUser(db, { id: 11, login: "sofia", name: "Sofia García", email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, {
  id: 4242, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true,
  default_branch: "main", language: "TypeScript", html_url: "https://github.com/contoso/payments", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
});

gh.releases = [
  { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
  { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Adds settlement retries and payment reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
];
gh.commits = [commit("a1", "feat(payments): settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))];
gh.pulls = [pull(3, "feat(payments): settlement retries", { state: "closed", merged_at: iso("2026-11-18T10:00:00") }), pull(7, "feat(auth): rotate session signing keys", { labels: ["security"] })];
gh.prCommits.set(7, [commit("b1", "feat(auth): rotate session signing keys", iso("2026-11-26T09:30:00"))]);

const events: { type: string; title: string }[] = [];
bus.subscribe((e) => events.push(e));

test("webhook signatures: HMAC-SHA256 with the shared secret, constant-time compare", () => {
  const body = JSON.stringify({ zen: "Design for failure." });
  assert.ok(hooks.verifySignature(body, hooks.signPayload(body)));
  assert.ok(!hooks.verifySignature(body, hooks.signPayload(body, "wrong")));
  assert.ok(!hooks.verifySignature(body + " ", hooks.signPayload(body)));
  assert.ok(!hooks.verifySignature(body, null));
});

test("first sync: imports, assesses releases, scores the open PR and publishes events", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  assert.equal(s.releasesChanged, 2);
  assert.equal(s.prsAssessed, 1);
  assert.deepEqual(events.filter((e) => e.type === "release.assessed").length, 2);
  const pr = events.find((e) => e.type === "pr.assessed")!;
  assert.match(pr.title, /^PR #7 scored \d+\/100 · /);
  const row = db.prepare("SELECT state, risk_score, decision FROM pr_assessments WHERE repository_id = ? AND number = 7").get(repo.id) as { state: string; risk_score: number };
  assert.equal(row.state, "open");
  assert.ok(events.some((e) => e.type === "sync.completed"));
});

test("unchanged second sync: nothing re-scored, no noise from the background schedule", async () => {
  events.length = 0;
  const s = await live.syncRepository(repo.id, { reason: "schedule" }, db);
  assert.equal(s.releasesChanged, 0);
  assert.equal(s.prsAssessed, 0);
  assert.equal(events.length, 0);
});

test("a push to the PR (updated_at changes) re-scores it; a forced webhook re-score works too", async () => {
  events.length = 0;
  gh.pulls[1] = pull(7, "feat(auth): rotate session signing keys + DB migration", { labels: ["security"], updated_at: iso("2026-11-26T12:00:00") });
  gh.prCommits.set(7, [...gh.prCommits.get(7)!, commit("b2", "feat(db): migration to add key_version column", iso("2026-11-26T11:50:00"))]);
  const s = await live.syncRepository(repo.id, { reason: "webhook", prNumbers: [7] }, db);
  assert.equal(s.prsAssessed, 1);
  const a = JSON.parse((db.prepare("SELECT content FROM pr_assessments WHERE number = 7").get() as { content: string }).content);
  assert.ok(a.explanations.some((e: { key: string }) => e.key === "risk.change.migration"));
});

test("concurrent syncs for one repository are serialised and coalesced", async () => {
  const before = gh.calls.filter((c) => c === "GET /repos/contoso/payments/releases").length;
  await Promise.all([live.syncRepository(repo.id, { reason: "webhook" }, db), live.syncRepository(repo.id, { reason: "webhook" }, db), live.syncRepository(repo.id, { reason: "webhook" }, db)]);
  const runs = gh.calls.filter((c) => c === "GET /repos/contoso/payments/releases").length - before;
  assert.equal(runs, 2); // one running + one coalesced follow-up, not three
});

test("read models: dashboard overview, releases, analytics and detail slugs", () => {
  const o = views.overview(db, user.id, new Date("2026-11-27T12:00:00Z"));
  assert.equal(o.repositories, 1);
  assert.equal(o.openPrs.length, 1);
  assert.equal(o.openPrs[0].href, `/releases/pr-${repo.id}-7`);
  assert.equal(o.recentReleases.length, 2);
  assert.equal(o.recentReleases[0].label, "v1.1.0");
  assert.ok(o.kpis.avgOpenRisk !== null);
  assert.equal(o.weekly.labels.length, 12);
  const an = views.analytics(db, user.id, new Date("2026-11-27T12:00:00Z"));
  assert.equal(an.totals.releases, 2);
  assert.equal(an.totals.assessedPrs, 1);
  assert.ok(an.drivers.length > 0);
  const d = views.liveDetail(db, user.id, `pr-${repo.id}-7`, () => null)!;
  assert.equal(d.kind, "pr");
  assert.equal(d.prNumber, 7);
  assert.equal(views.liveDetail(db, 999, `pr-${repo.id}-7`, () => null), null); // other users can't see it
});

test("merged PR: candidate closed and a pr.closed event published", async () => {
  events.length = 0;
  gh.pulls[1] = { ...pull(7, "feat(auth): rotate session signing keys + DB migration", { state: "closed", merged_at: iso("2026-11-27T09:00:00"), updated_at: iso("2026-11-27T09:00:00") }) };
  await live.syncRepository(repo.id, { reason: "webhook" }, db);
  assert.equal((db.prepare("SELECT state FROM pr_assessments WHERE number = 7").get() as { state: string }).state, "merged");
  assert.ok(events.some((e) => e.type === "pr.closed" && e.title === "PR #7 merged"));
  assert.equal(views.overview(db, user.id).openPrs.length, 0);
});

test("webhook registration: created once, then updated in place when the public URL changes", async () => {
  const first = await live.ensureAllWebhooks(db, user.id);
  assert.equal(first[0].status, "active");
  assert.equal(gh.hooks.length, 1);
  assert.equal(gh.hooks[0].config.url, "https://riq-demo.trycloudflare.com/api/webhooks/github");
  process.env.PUBLIC_URL = "https://riq-new.trycloudflare.com";
  await live.ensureAllWebhooks(db, user.id);
  assert.equal(gh.hooks.length, 1);
  assert.equal(gh.hooks[0].config.url, "https://riq-new.trycloudflare.com/api/webhooks/github");
  assert.equal(hooks.webhookStatusFor(db, repo.id)?.status, "active");
});

test("webhook endpoint: rejects bad signatures, accepts signed events and syncs in the background", async () => {
  const { POST } = await import("../app/api/webhooks/github/route");
  const body = JSON.stringify({ action: "opened", repository: { id: 4242 }, pull_request: pull(9, "fix(api): validate payment amount") });
  gh.pulls.push(pull(9, "fix(api): validate payment amount"));
  gh.prCommits.set(9, [commit("c9", "fix(api): validate payment amount", iso("2026-11-26T09:40:00"))]);
  const req = (sig: string, event = "pull_request") => new Request("http://x/api/webhooks/github", { method: "POST", body, headers: { "x-hub-signature-256": sig, "x-github-event": event } });
  assert.equal((await POST(req("sha256=deadbeef"))).status, 401);
  events.length = 0;
  const res = await POST(req(hooks.signPayload(body)));
  assert.equal(res.status, 202);
  assert.ok(events.some((e) => e.type === "webhook.received" && e.title === "GitHub: PR #9 opened"));
  for (let i = 0; i < 50 && !events.some((e) => e.type === "pr.assessed"); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(events.some((e) => e.type === "pr.assessed" && e.title.startsWith("PR #9 scored")));
  assert.ok(hooks.webhookStatusFor(db, repo.id)?.last_delivery_at);
});

test("event bus keeps a replay buffer for reconnecting clients", () => {
  const e = bus.publish({ userId: 1, repositoryId: 1, repository: "x/y", type: "sync.completed", title: "t" });
  assert.ok(bus.recentEvents(e.id - 1).some((x) => x.id === e.id));
  assert.equal(bus.recentEvents(e.id).length, 0);
});
