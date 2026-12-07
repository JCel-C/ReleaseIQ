// Notifications, service inventory and Help/FAQ tests (simulated GitHub, in-memory SQLite). Run with: npm test
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const n = await import("../lib/notifications");
const svc = await import("../lib/services");
const { decideApproval } = await import("../lib/governance/store");
const { FAQ } = await import("../components/help/faq");

// ------------------------------------------------------------------ fake GitHub
const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pull = (num: number, title: string, o: Partial<{ state: string; merged_at: string | null; labels: string[] }> = {}) => ({
  id: 5000 + num, number: num, title, body: "Implements the change with tests. Rollout behind a feature flag.", state: o.state ?? "open", draft: false, user: { login: "maya" },
  head: { ref: `feat/${num}`, sha: `head${num}` }, base: { ref: "main" }, merge_commit_sha: null, labels: (o.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/contoso/payments/pull/${num}`,
  created_at: iso("2026-11-26T09:00:00"), updated_at: iso("2026-11-26T10:00:00"), closed_at: null, merged_at: o.merged_at ?? null,
});
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Adds settlement retries and payment reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  commits: [commit("a1", "feat(payments): settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [pull(3, "feat(payments): settlement retries", { state: "closed", merged_at: iso("2026-11-18T10:00:00") }), pull(7, "feat(auth): rotate session signing keys and migrate the sessions table", { labels: ["security"] })],
  prCommits: new Map([[7, [commit("b1", "feat(auth): rotate session signing keys", iso("2026-11-26T09:30:00")), commit("b2", "feat(db): migration to add key_version column", iso("2026-11-26T09:40:00"))]]]),
};
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const page = url.searchParams.get("page");
  let m;
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)\/commits$/))) return ok(page ? [] : gh.prCommits.get(Number(m[1])) ?? []);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)$/))) return ok(gh.pulls.find((p) => p.number === Number(m![1])));
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: `Not Found: ${method} ${path}` }, 404);
}) as typeof fetch;

const db = getDb();
const user = q.upsertUser(db, { id: 21, login: "sofia", name: "Sofia García", email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 22, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, {
  id: 4242, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: "Card and bank payments", private: true,
  default_branch: "main", language: "TypeScript", html_url: "https://github.com/contoso/payments", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
});

test("setup: the fake repository imports and scores", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
});

// ------------------------------------------------------------------ notifications
test("toIso: SQLite and ISO timestamps compare correctly", () => {
  assert.equal(n.toIso("2026-11-30 06:14:12"), "2026-11-30T06:14:12.000Z");
  assert.equal(n.toIso("2026-11-30T06:14:12Z"), "2026-11-30T06:14:12.000Z");
  assert.equal(n.toIso("2026-11-30T08:14:12+02:00"), "2026-11-30T06:14:12.000Z");
});

test("notifications: pending approvals and new scores, all unread at first", () => {
  const f = n.notificationsFor(db, user.id, new Date());
  assert.equal(f.mode, "live");
  const pending = (db.prepare("SELECT COUNT(*) AS c FROM approvals WHERE user_id = ? AND status = 'pending'").get(user.id) as { c: number }).c;
  assert.ok(pending > 0, "the open PR should need approvals");
  const approval = f.attention.find((x) => x.id.startsWith("approval:pr:"));
  assert.ok(approval, "an approval request is listed under needs attention");
  assert.match(approval!.title, /contoso\/payments PR #7 is waiting for approval/);
  assert.equal(approval!.href, `/releases/pr-${repo.id}-7`);
  assert.ok(f.activity.some((x) => x.title.startsWith("PR #7 scored")), "the PR score is in recent activity");
  assert.ok(f.activity.some((x) => x.href === "/releases/live-2"), "the release score is in recent activity");
  assert.equal(f.lastReadAt, null);
  assert.equal(f.unread, f.attention.length + f.activity.length);
  for (let i = 1; i < f.activity.length; i++) assert.ok(f.activity[i - 1].at >= f.activity[i].at, "newest first");
});

test("notifications: mark all as read clears the count; later events are unread again", () => {
  const readAt = new Date(Date.now() + 1000);
  n.markAllRead(db, user.id, readAt);
  const f = n.notificationsFor(db, user.id, new Date());
  assert.equal(f.unread, 0);
  assert.ok(f.attention.length > 0, "attention items stay listed after reading");
  assert.ok(f.attention.every((x) => !x.unread));

  // a decision after the read point shows up as unread activity
  const row = db.prepare("SELECT id FROM approvals WHERE user_id = ? AND status = 'pending' LIMIT 1").get(user.id) as { id: number };
  decideApproval(db, user.id, "lead-dev", row.id, "approved", "Looks good");
  db.prepare("UPDATE audit_events SET at = ? WHERE id = (SELECT MAX(id) FROM audit_events)").run(new Date(Date.now() + 5000).toISOString());
  const g = n.notificationsFor(db, user.id, new Date());
  const decided = g.activity.find((x) => x.title.startsWith("lead-dev approved"));
  assert.ok(decided, "approval decision is in activity");
  assert.equal(decided!.tone, "success");
  assert.equal(decided!.unread, true);
  assert.equal(g.unread, 1);
});

test("notifications: a failing sync needs attention", () => {
  db.prepare("INSERT INTO sync_runs (repository_id, status, scope, error, finished_at) VALUES (?, 'failed', '{}', 'GitHub returned 401: token revoked', datetime('now'))").run(repo.id);
  const f = n.notificationsFor(db, user.id, new Date());
  const fail = f.attention.find((x) => x.id === `syncfail:${repo.id}`);
  assert.ok(fail);
  assert.equal(fail!.tone, "danger");
  assert.match(fail!.detail!, /token revoked/);
  assert.equal(f.attention[0].tone, "danger", "danger items are listed first");
});

test("notifications are scoped to the user", () => {
  const f = n.notificationsFor(db, other.id, new Date());
  assert.equal(f.attention.length, 0);
  assert.equal(f.activity.length, 0);
});

test("demo notifications: blocked and waiting releases, scores, links to demo pages", () => {
  const f = n.demoNotifications(new Date("2026-11-27T12:00:00Z"));
  assert.equal(f.mode, "demo");
  assert.ok(f.attention.some((x) => x.tone === "danger" && /blocked by policy/.test(x.title)));
  assert.ok(f.attention.some((x) => /waiting for approval/.test(x.title)));
  assert.ok([...f.attention, ...f.activity].every((x) => !x.href || /^\/releases\/rel-\d+$/.test(x.href)));
  assert.equal(f.unread, [...f.attention, ...f.activity].filter((x) => x.unread).length);
});

// ------------------------------------------------------------------ services
test("service inventory: one row per repository with releases, PRs, sync health", () => {
  const inv = svc.serviceInventory(db, user.id, new Date("2026-11-27T12:00:00Z"));
  assert.equal(inv.mode, "live");
  assert.equal(inv.services.length, 1);
  const s = inv.services[0];
  assert.equal(s.name, "payments");
  assert.equal(s.repository, "contoso/payments");
  assert.equal(s.language, "TypeScript");
  assert.equal(s.url, "https://github.com/contoso/payments");
  assert.equal(s.latestRelease?.label, "v1.1.0");
  assert.equal(s.latestRelease?.href, "/releases/live-2");
  assert.equal(s.releases90d, 2);
  assert.ok(s.avgRisk90d !== null && s.avgRisk90d > 0);
  assert.equal(s.openPrs, 1);
  assert.equal(s.riskiestOpenPr?.href, `/releases/pr-${repo.id}-7`);
  assert.equal(s.syncStatus, "failed"); // the failing run inserted above is the latest
  assert.match(s.syncError!, /token revoked/);
  assert.equal(inv.totals.failingSyncs, 1);
  assert.equal(svc.serviceInventory(db, other.id).services.length, 0, "scoped to the user");
});

test("demo inventory: the Contoso catalog with dependencies both ways", () => {
  const inv = svc.demoInventory();
  assert.equal(inv.mode, "demo");
  assert.equal(inv.services.length, 12);
  const pay = inv.services.find((s) => s.id === "payments-api")!;
  assert.equal(pay.criticality, "high");
  assert.ok(pay.dependsOn.some((d) => d.id === "ledger-core"));
  assert.ok(pay.dependsOn.some((d) => d.id === "stripe" && d.kind === "external"));
  assert.ok(pay.usedBy.some((d) => d.id === "checkout-web"));
  assert.ok(pay.latestRelease?.href.startsWith("/releases/rel-"));
  const risk = (s: (typeof inv.services)[number]) => Math.max(s.latestRelease?.risk ?? 0, s.riskiestOpenPr?.risk ?? 0);
  for (let i = 1; i < inv.services.length; i++) assert.ok(risk(inv.services[i - 1]) >= risk(inv.services[i]), "riskiest first");
});

// ------------------------------------------------------------------ help
test("FAQ: unique ids, non-empty answers, and every link points at a real page", () => {
  const ids = new Set<string>();
  for (const s of FAQ) {
    assert.ok(s.items.length > 0, s.id);
    for (const f of s.items) {
      const id = `${s.id}-${f.id}`;
      assert.ok(!ids.has(id), `duplicate ${id}`);
      ids.add(id);
      assert.ok(f.q.trim() && f.a.trim().length > 40, id);
      for (const [, href] of f.a.matchAll(/\]\((\/[^)]*)\)/g)) {
        // Pages live in route groups: app/(app)/… (the app) and app/(public)/… (landing, sign-in)
        const path = href === "/" ? "" : href.split(/[?#]/)[0];
        // …or a dynamic segment such as /legal/[slug] (the slug itself is checked by the legal tests)
        const parent = path.replace(/\/[^/]+$/, "");
        const routes = ["app", "app/(app)", "app/(public)"].flatMap((d) => [`${d}${path}/page.tsx`, `${d}${parent}/[slug]/page.tsx`]);
        assert.ok(routes.some((r) => existsSync(r)), `${id} links to ${href}, but no page exists for it`);
      }
    }
  }
  // the facts most likely to drift from the engine
  const text = JSON.stringify(FAQ);
  assert.match(text, /\*\*High\*\*: 55 to 74/);
  assert.match(text, /\*\*Critical\*\*: 75 and above/);
});

// ------------------------------------------------------------------ AI Analysis (live)
test("AI Analysis: queue of open PRs and recent releases, riskiest first, with the selected assessment", async () => {
  const { analysisFor } = await import("../lib/live/analysis");
  const { queue, sel } = analysisFor(db, user.id);
  assert.ok(queue.some((q) => q.kind === "pr") && queue.some((q) => q.kind === "release"));
  for (let i = 1; i < queue.length; i++) assert.ok(queue[i - 1].risk >= queue[i].risk, "riskiest first");
  assert.equal(sel?.slug, queue[0].href.replace("/releases/", ""), "defaults to the riskiest");
  assert.ok(sel!.d.assessment.narrative.executiveSummary.headline.length > 0);
  assert.ok(["Compliant", "Needs action", "Blocked"].includes(sel!.governance.gate.status));

  const rel = analysisFor(db, user.id, "live-1");
  assert.equal(rel.sel?.slug, "live-1");
  assert.equal(rel.sel?.d.kind, "release");
  assert.ok(rel.sel?.similar !== undefined);
  assert.equal(analysisFor(db, user.id, "rel-2481").sel?.slug, sel!.slug, "unknown or demo ids fall back to the riskiest");
  const theirs = analysisFor(db, other.id, "live-1");
  assert.equal(theirs.queue.length, 0, "scoped to the user");
  assert.equal(theirs.sel, null);
});

test("AI Analysis: a newly imported release shows up on the next render (no stale data)", async () => {
  const { analysisFor } = await import("../lib/live/analysis");
  const before = analysisFor(db, user.id).queue.length;
  gh.releases.push({ id: 3, tag_name: "v1.2.0", name: "v1.2.0", body: "Adds payment reconciliation retries and a sessions table migration, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-29T10:00:00"), published_at: iso("2026-11-29T10:00:00") });
  const s = await live.syncRepository(repo.id, { reason: "webhook" }, db);
  assert.equal(s.status, "succeeded", s.error);
  const after = analysisFor(db, user.id);
  assert.equal(after.queue.length, before + 1);
  const added = after.queue.find((q) => q.label === "v1.2.0");
  assert.ok(added, "the new release is in the queue");
  assert.equal(analysisFor(db, user.id, added!.href.replace("/releases/", "")).sel?.d.assessment.tagName, "v1.2.0");
});
