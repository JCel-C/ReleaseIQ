// Repository picker: narrowing the screens to one or more repositories. Two simulated GitHub
// repositories; in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const iso = (d: string) => `${d}Z`;
const data = (repo: string, n: number) => ({
  releases: [
    { id: n * 10 + 1, tag_name: "v1.0.0", name: "v1.0.0", body: "First release, documented and tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: n * 10 + 2, tag_name: "v1.1.0", name: "v1.1.0", body: `${repo} improvements, documented and tested in staging.`, draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  pulls: [{ id: n * 100 + 1, number: n, title: `${repo}: improve retries`, body: "Adds retries with tests.", state: "closed", draft: false, user: { login: "maya" }, head: { ref: "feat/x", sha: `h${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-15T09:00:00"), updated_at: iso("2026-11-16T10:00:00"), closed_at: iso("2026-11-16T10:00:00"), merged_at: iso("2026-11-16T10:00:00") }],
  commits: [
    { sha: `${n}c1`.padStart(40, "0"), html_url: "#", commit: { message: `${repo}: improve retries (#${n})`, author: { name: "maya", email: "", date: iso("2026-11-16T10:00:00") }, committer: { date: iso("2026-11-16T10:00:00") } }, author: { login: "maya" }, parents: [{ sha: "p" }] },
    { sha: `${n}c0`.padStart(40, "0"), html_url: "#", commit: { message: "chore: init", author: { name: "maya", email: "", date: iso("2026-11-05T10:00:00") }, committer: { date: iso("2026-11-05T10:00:00") } }, author: { login: "maya" }, parents: [{ sha: "p" }] },
  ],
});
const gh: Record<string, ReturnType<typeof data>> = { payments: data("payments", 3), ledger: data("ledger", 4) };
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const m = url.pathname.match(/^\/repos\/contoso\/(\w+)\/(pulls|commits|releases)$/);
  if ((init?.method ?? "GET") === "GET" && m && gh[m[1]]) return ok(url.searchParams.get("page") ? [] : gh[m[1]][m[2] as "pulls"]);
  if (url.pathname.endsWith("/hooks")) return ok(init?.method === "POST" ? { id: 1, config: { url: "x" }, events: [], active: true } : [], init?.method === "POST" ? 201 : 200);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const views = await import("../lib/live/views");
const { resolveScope, parseScope } = await import("../lib/live/repoScope");
const { listSubjects, governanceSummary } = await import("../lib/governance/store");
const { listAudit } = await import("../lib/governance/audit");
const { serviceInventory } = await import("../lib/services");
const { analysisFor } = await import("../lib/live/analysis");

const db = getDb();
const user = q.upsertUser(db, { id: 71, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 72, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = (id: number, name: string) => q.connectRepository(db, user.id, { id, name, full_name: `contoso/${name}`, owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
const payments = repo(8101, "payments");
const ledger = repo(8102, "ledger");
const othersRepo = q.connectRepository(db, other.id, { id: 8103, name: "secret", full_name: "eve/secret", owner: { login: "eve" }, description: null, private: true, default_branch: "main", language: null, html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

test("setup: both repositories imported and scored", async () => {
  for (const r of [payments, ledger]) assert.equal((await live.syncRepository(r.id, { reason: "manual" }, db)).status, "succeeded");
  assert.deepEqual([...new Set(views.releaseItems(db, user.id).map((r) => r.repositoryId))].sort(), [payments.id, ledger.id].sort());
});

test("the picker's selection is validated: only the workspace's repositories; none or all means all", () => {
  assert.deepEqual(parseScope("3, 1,x,-2,1"), [3, 1]);
  assert.deepEqual(resolveScope(db, user.id, String(ledger.id)), [ledger.id]);
  assert.deepEqual(resolveScope(db, user.id, `${ledger.id},${othersRepo.id}`), [ledger.id], "another workspace's repository is ignored");
  assert.equal(resolveScope(db, user.id, `${payments.id},${ledger.id}`), null, "everything ticked = all");
  assert.equal(resolveScope(db, user.id, ""), null);
  assert.equal(resolveScope(db, user.id, String(othersRepo.id)), null, "nothing valid = all");
});

test("releases, PRs, dashboard and analytics show only the selected repositories", () => {
  const only = [ledger.id];
  assert.ok(views.releaseItems(db, user.id, 200, only).every((r) => r.repositoryId === ledger.id));
  assert.equal(views.releaseItems(db, user.id, 200, only).length, 2);
  const o = views.overview(db, user.id, new Date("2026-11-25T00:00:00Z"), only);
  assert.equal(o.repositories, 1);
  assert.ok(o.recentReleases.every((r) => r.service === "ledger"));
  const a = views.analytics(db, user.id, new Date("2026-11-25T00:00:00Z"), only);
  assert.equal(a.totals.releases, 2);
  assert.deepEqual(a.byRepository.map((x) => x.label), ["ledger"]);
  assert.equal(views.analytics(db, user.id, new Date("2026-11-25T00:00:00Z")).totals.releases, 4, "no selection = all");
  assert.deepEqual(views.releaseItems(db, user.id, 200, []), [], "an empty list matches nothing (never 'all')");
});

test("AI analysis, approvals, governance, services and audit follow the selection", () => {
  const only = [payments.id];
  assert.ok(analysisFor(db, user.id, undefined, 15, only).queue.every((x) => x.repositoryId === payments.id));
  assert.ok(listSubjects(db, user.id, { includeClosed: true, repos: only }).every((s) => s.repositoryId === payments.id));
  assert.ok(listSubjects(db, user.id, { includeClosed: true }).some((s) => s.repositoryId === ledger.id));
  const keys = Object.keys(governanceSummary(db, user.id, undefined, only).byKey);
  assert.ok(keys.every((k) => !k.startsWith(`p${ledger.id}-`)));
  assert.deepEqual(serviceInventory(db, user.id, new Date(), only).services.map((s) => s.name), ["payments"]);
  const events = listAudit(db, { userId: user.id, repositoryIds: only, limit: 500 });
  assert.ok(events.length > 0);
  assert.ok(events.every((e) => e.repository_id === null || e.repository_id === payments.id), "selected repository plus workspace-wide events");
  assert.ok(listAudit(db, { userId: user.id, limit: 500 }).some((e) => e.repository_id === ledger.id));
});
