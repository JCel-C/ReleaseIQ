// Run with: npm test   (uses an in-memory SQLite DB and a mocked GitHub API)
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { GitHubClient } = await import("../lib/server/github");
const { importRepository } = await import("../lib/server/importer");
const { encrypt, decrypt } = await import("../lib/server/crypto");

// --- mock GitHub -----------------------------------------------------------
const pr = (n: number, merged = true) => ({
  id: 1000 + n, number: n, title: `PR ${n}`, body: "body", state: merged ? "closed" : "open", draft: false,
  user: { login: "maya" }, head: { ref: `feat/${n}` }, base: { ref: "main" }, merge_commit_sha: merged ? `m${n}` : null,
  labels: [{ name: "payments" }], html_url: `https://github.com/acme/pay/pull/${n}`,
  created_at: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T10:00:00Z`, updated_at: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T12:00:00Z`,
  closed_at: merged ? "2026-11-20T10:00:00Z" : null, merged_at: merged ? "2026-11-20T10:00:00Z" : null,
});
const commit = (i: number) => ({
  sha: `c${String(i).padStart(39, "0")}`, html_url: `https://github.com/acme/pay/commit/sha${i}`,
  commit: { message: `commit ${i}`, author: { name: "Maya", email: "m@x.io", date: "2026-11-20T10:00:00Z" }, committer: { date: `2026-11-${String(1 + (i % 27)).padStart(2, "0")}T10:00:00Z` } },
  author: { login: "maya" }, parents: [{ sha: "p" }],
});
const release = (i: number) => ({
  id: 5000 + i, tag_name: `v4.${i}.0`, name: `v4.${i}.0`, body: "notes", draft: false, prerelease: false, target_commitish: "main",
  author: { login: "maya" }, html_url: `https://github.com/acme/pay/releases/v4.${i}.0`, created_at: "2026-11-01T00:00:00Z", published_at: `2026-11-${String(1 + i).padStart(2, "0")}T00:00:00Z`,
});

const data: Record<string, unknown[]> = {
  pulls: Array.from({ length: 150 }, (_, i) => pr(i + 1, i % 3 !== 0)),
  commits: Array.from({ length: 230 }, (_, i) => commit(i)),
  releases: Array.from({ length: 12 }, (_, i) => release(i)),
};
const calls: string[] = [];
globalThis.fetch = (async (input: string | URL) => {
  const url = new URL(String(input));
  calls.push(url.pathname + url.search);
  if (url.pathname.endsWith("/empty/commits")) return new Response(JSON.stringify({ message: "Git Repository is empty." }), { status: 409 });
  if (url.pathname.includes("/ratelimited/")) return new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" } });
  const kind = url.pathname.split("/").pop()!;
  const all = data[kind] ?? [];
  const page = Number(url.searchParams.get("page") ?? 1);
  const per = Number(url.searchParams.get("per_page") ?? 30);
  const slice = all.slice((page - 1) * per, page * per);
  const headers: Record<string, string> = {};
  if (page * per < all.length) {
    const next = new URL(url); next.searchParams.set("page", String(page + 1));
    headers.link = `<${next}>; rel="next", <${url}>; rel="last"`;
  }
  return new Response(JSON.stringify(slice), { status: 200, headers });
}) as typeof fetch;

// --- tests -----------------------------------------------------------------
const db = getDb();
const user = q.upsertUser(db, { id: 42, login: "maya", name: "Maya Chen", email: null, avatar_url: "https://x" });
const ghRepo = (id: number, name: string) => ({ id, name, full_name: `acme/${name}`, owner: { login: "acme" }, description: "d", private: true, default_branch: "main", language: "TypeScript", html_url: `https://github.com/acme/${name}`, pushed_at: "2026-11-27T00:00:00Z", updated_at: "", stargazers_count: 0, archived: false });

test("token encryption round-trips and is not plaintext", () => {
  const enc = encrypt("gho_secret123");
  assert.notEqual(enc.includes("gho_secret123"), true);
  assert.equal(decrypt(enc), "gho_secret123");
});

test("sessions resolve to the user and can be deleted", () => {
  q.createSession(db, "sess1", user.id, new Date(Date.now() + 86400_000));
  assert.equal(q.getSessionUser(db, "sess1")?.login, "maya");
  q.createSession(db, "expired", user.id, new Date(Date.now() - 1000));
  assert.equal(q.getSessionUser(db, "expired"), undefined);
  q.deleteSession(db, "sess1");
  assert.equal(q.getSessionUser(db, "sess1"), undefined);
});

test("imports PRs, commits and releases with pagination and limits", async () => {
  const repo = q.connectRepository(db, user.id, ghRepo(1, "pay"));
  const r = await importRepository(db, new GitHubClient("t"), repo, { pulls: true, commits: true, releases: true }, { pulls: 120, commits: 500, releases: 100 });
  assert.equal(r.status, "succeeded", r.error);
  assert.deepEqual([r.pulls, r.commits, r.releases], [120, 230, 12]);
  assert.equal(r.assessments?.assessed, 12, "engine runs after import"); // one assessment per release
  assert.equal(r.assessments?.error, undefined);
  const s = q.getRepository(db, user.id, repo.id)!;
  assert.deepEqual([s.pull_count, s.commit_count, s.release_count], [120, 230, 12]);
  assert.equal(s.last_sync_status, "succeeded");
  assert.ok(s.last_synced_at);
  assert.equal(q.listPulls(db, repo.id, 5).length, 5);
  assert.equal(q.listReleases(db, repo.id, 1)[0].tag_name, "v4.11.0"); // newest first
  assert.ok(calls.some((c) => c.includes("/commits?sha=main")));
});

test("re-import is idempotent (upserts, no duplicates)", async () => {
  const repo = q.listRepositories(db, user.id)[0];
  await importRepository(db, new GitHubClient("t"), repo, { pulls: true, commits: true, releases: true }, { pulls: 120, commits: 500, releases: 100 });
  const s = q.getRepository(db, user.id, repo.id)!;
  assert.deepEqual([s.pull_count, s.commit_count, s.release_count], [120, 230, 12]);
  assert.equal(q.listSyncRuns(db, repo.id).length, 2);
});

test("scope limits what is imported", async () => {
  const repo = q.connectRepository(db, user.id, ghRepo(2, "web"));
  const r = await importRepository(db, new GitHubClient("t"), repo, { pulls: false, commits: false, releases: true });
  assert.deepEqual([r.pulls, r.commits, r.releases], [0, 0, 12]);
});

test("empty repository yields zero commits, not a failure", async () => {
  const repo = q.connectRepository(db, user.id, ghRepo(3, "empty"));
  const r = await importRepository(db, new GitHubClient("t"), repo, { pulls: false, commits: true, releases: false });
  assert.equal(r.status, "succeeded");
  assert.equal(r.commits, 0);
});

test("rate limit is recorded as a failed sync run", async () => {
  const repo = q.connectRepository(db, user.id, ghRepo(4, "ratelimited"));
  const r = await importRepository(db, new GitHubClient("t"), repo, { pulls: true, commits: false, releases: false });
  assert.equal(r.status, "failed");
  assert.match(r.error!, /rate limit/);
  assert.equal(q.getRepository(db, user.id, repo.id)!.last_sync_status, "failed");
});

test("deleting a repository cascades its imported data", () => {
  const repo = q.listRepositories(db, user.id).find((r) => r.name === "pay")!;
  assert.ok(q.deleteRepository(db, user.id, repo.id));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM pull_requests WHERE repository_id = ?").get(repo.id) as { n: number }).n, 0);
  assert.equal(q.deleteRepository(db, 999, repo.id), false);
});
