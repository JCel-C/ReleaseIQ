// Keeping syncs working: GitHub login renewal (single-use refresh tokens), stopped syncs recorded once,
// the owner's email and the Platform console. Simulated GitHub and Microsoft APIs. Run with: npm test
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.PUBLIC_URL = "https://steward.example.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
process.env.GITHUB_CLIENT_ID = "Iv1.testclient";
process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
delete process.env.GITHUB_APP_ID;
delete process.env.ALERT_WEBHOOK_URL;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { decrypt, encrypt } = await import("../lib/server/crypto");
const { GitHubError } = await import("../lib/server/github");
const ut = await import("../lib/github/userToken");
const live = await import("../lib/live/sync");
const health = await import("../lib/live/syncHealth");
const { checkSync, needsReconnect } = await import("../lib/monitoring/checks");
const { repositoriesByOwner } = await import("../lib/platformOverview");
const { listAudit } = await import("../lib/governance/audit");

const HOUR = 3_600_000;
const gh = { valid: new Set<string>(), refresh: "ghr_1", n: 1, renewals: 0, mode: "ok" as "ok" | "down" | "badclient", during: null as null | (() => void), mails: [] as { to: string; subject: string; html: string }[], mailDown: false };

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const ok = (b: unknown, status = 200) => new Response(status === 202 ? null : JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  if (url.pathname === "/login/oauth/access_token") {
    gh.renewals++;
    const b = JSON.parse(String(init!.body));
    assert.equal(b.grant_type, "refresh_token");
    await new Promise((r) => setTimeout(r, 5));
    gh.during?.();
    if (gh.mode === "down") return new Response("<html>", { status: 503 });
    if (gh.mode === "badclient") return ok({ error: "incorrect_client_credentials" });
    if (b.refresh_token !== gh.refresh) return ok({ error: "bad_refresh_token", error_description: "The refresh token passed is incorrect or expired." });
    gh.n++;
    gh.refresh = `ghr_${gh.n}`;
    gh.valid = new Set([`ghu_${gh.n}`]);
    return ok({ access_token: `ghu_${gh.n}`, expires_in: 28800, refresh_token: gh.refresh, refresh_token_expires_in: 15897600, scope: "", token_type: "bearer" });
  }
  if (url.hostname === "login.microsoftonline.com") return ok({ access_token: ["e30", Buffer.from(JSON.stringify({ roles: ["Mail.Send"] })).toString("base64url"), "sig"].join("."), expires_in: 3600 });
  if (url.hostname === "graph.microsoft.com") {
    if (gh.mailDown) return ok({ error: { message: "blocked" } }, 500);
    const m = JSON.parse(String(init!.body)).message;
    gh.mails.push({ to: m.toRecipients[0].emailAddress.address, subject: m.subject, html: m.body.content });
    return ok(null, 202);
  }
  const auth = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer ", "");
  if (!gh.valid.has(auth)) return ok({ message: "Bad credentials" }, 401);
  if (/\/actions\/runs$/.test(url.pathname)) return ok({ workflow_runs: [] });
  return ok([]);
}) as typeof fetch;

const db = getDb();
const user = q.upsertUser(db, { id: 77, login: "olivia", name: "Olivia <b>Q", email: "olivia@example.com", avatar_url: "" });
const connect = (id: number, name: string) => q.connectRepository(db, user.id, { id, name, full_name: `example-org/${name}`, owner: { login: "example-org" }, description: null, private: true, default_branch: "main", language: null, html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
const repo = connect(1, "payments");
const login = (hoursLeft: number, now = Date.now()) => {
  gh.valid = new Set([`ghu_${gh.n}`]);
  ut.saveLogin(db, user.id, { accessToken: `ghu_${gh.n}`, tokenType: "bearer", scopes: "", expiresIn: 28800, refreshToken: gh.refresh, refreshExpiresIn: 15897600 }, now - (8 - hoursLeft) * HOUR);
};
const cfg = { tenant: "t", clientId: "c", clientSecret: "s", sender: "hello@releasesteward.com" };
const audits = (action: string) => (db.prepare(`SELECT COUNT(*) AS n FROM audit_events WHERE action = ?`).get(action) as { n: number }).n;

beforeEach(() => {
  Object.assign(gh, { renewals: 0, mode: "ok", during: null, mails: [], mailDown: false });
  db.exec(`DELETE FROM repository_sync_problems; DELETE FROM sync_runs`);
});

test("a fresh login is used as it is; an expired one is renewed and both new tokens are saved encrypted", async () => {
  login(5);
  assert.equal(await ut.userToken(db, user.id), `ghu_${gh.n}`);
  assert.equal(gh.renewals, 0);
  login(-1);
  gh.valid.clear();
  const s = await live.syncRepository(repo.id, { reason: "schedule" }, db);
  assert.equal(s.status, "succeeded", s.error);
  assert.equal(gh.renewals, 1);
  const row = db.prepare(`SELECT refresh_token_enc FROM github_token_renewals WHERE user_id = ?`).get(user.id) as { refresh_token_enc: string };
  assert.ok(!row.refresh_token_enc.includes("ghr_"));
  assert.equal(decrypt(row.refresh_token_enc), gh.refresh);
  assert.equal(await ut.userToken(db, user.id, Date.now() + 9 * HOUR), `ghu_${gh.n}`, "renews again with the new refresh token");
  assert.equal(gh.renewals, 2);
});

test("many syncs at once renew once: a refresh token only works one time", async () => {
  login(0);
  const got = await Promise.all(Array.from({ length: 8 }, () => ut.userToken(db, user.id)));
  assert.equal(gh.renewals, 1);
  assert.deepEqual(new Set(got), new Set([`ghu_${gh.n}`]));
});

test("a login that lands during a renewal wins, whether the renewal works or is refused", async () => {
  for (const refused of [false, true]) {
    login(-1);
    if (refused) gh.refresh = "ghr_other";
    gh.during = () => ut.saveLogin(db, user.id, { accessToken: "ghu_new", tokenType: "bearer", scopes: "", expiresIn: 28800, refreshToken: "ghr_new" });
    assert.equal(await ut.userToken(db, user.id), "ghu_new");
    assert.equal(decrypt(q.getGithubAccount(db, user.id)!.access_token_enc), "ghu_new");
    assert.equal(decrypt((db.prepare(`SELECT refresh_token_enc AS t FROM github_token_renewals`).get() as { t: string }).t), "ghr_new");
  }
});

test("GitHub being down isn't an expired login; a refused refresh token is, and isn't asked again", async () => {
  login(-1);
  gh.mode = "down";
  await assert.rejects(ut.userToken(db, user.id), (e: unknown) => e instanceof GitHubError && e.status === 503 && health.problemKind(e) === "error");
  gh.mode = "badclient";
  await assert.rejects(ut.userToken(db, user.id), (e: unknown) => e instanceof GitHubError && health.problemKind(e) === "error" && !needsReconnect(e.message));
  gh.mode = "ok";
  login(0.1); // still valid for 6 minutes: a failed renewal doesn't matter yet
  gh.mode = "down";
  assert.equal(await ut.userToken(db, user.id), `ghu_${gh.n}`);
  gh.mode = "ok";
  login(-1);
  gh.refresh = "ghr_someone_else";
  gh.renewals = 0;
  for (let i = 0; i < 3; i++) await assert.rejects(ut.userToken(db, user.id), (e: unknown) => e instanceof GitHubError && e.status === 401 && needsReconnect(e.message));
  assert.equal(gh.renewals, 1);
  login(8);
  assert.equal(await ut.userToken(db, user.id), `ghu_${gh.n}`, "logging in again fixes it");
});

test("logins without a refresh token work as before, and a later one clears old renewal data", async () => {
  login(5);
  ut.saveLogin(db, user.id, { accessToken: "gho_plain", tokenType: "bearer", scopes: "repo" });
  assert.equal(db.prepare(`SELECT 1 FROM github_token_renewals`).get(), undefined);
  assert.equal(await ut.userToken(db, user.id, Date.now() + 1000 * HOUR), "gho_plain");
  assert.equal(await ut.userToken(db, 99999), null);
});

test("a lasting failure is recorded once, shows as stopped after 3, and the recovery is recorded", async () => {
  q.saveGithubToken(db, user.id, encrypt("ghu_dead"), "bearer", "");
  db.exec(`DELETE FROM github_token_renewals`);
  gh.valid.clear();
  const failed = audits("sync.failed");
  for (let i = 1; i <= 6; i++) {
    const s = await live.syncRepository(repo.id, { reason: "schedule" }, db);
    assert.equal(s.status, "failed");
    assert.equal(health.stoppedSyncs(db, user.id).length, i >= health.STOPPED_AFTER ? 1 : 0);
  }
  assert.equal(audits("sync.failed"), failed + 1, "one audit line, not one per attempt");
  await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(audits("sync.failed"), failed + 2, "a person pressing Sync now is recorded");
  assert.equal(health.stoppedSyncs(db, user.id)[0].kind, "access");
  assert.deepEqual(repositoriesByOwner(db, new Date()).get(user.id)?.[0].syncStopped?.kind, "access");
  login(8);
  assert.equal((await live.syncRepository(repo.id, { reason: "schedule" }, db)).status, "succeeded");
  assert.equal(health.stoppedSyncs(db, user.id).length, 0);
  assert.equal(repositoriesByOwner(db, new Date()).get(user.id)?.[0].syncStopped, null);
  assert.match(listAudit(db, { userId: user.id })[0].summary, /syncing again/);
});

test("no GitHub login at all is a failed sync that monitoring can see, not a silent skip", async () => {
  db.exec(`DELETE FROM github_accounts; DELETE FROM github_token_renewals`);
  for (let i = 0; i < 3; i++) assert.equal((await live.syncRepository(repo.id, { reason: "schedule" }, db)).status, "failed");
  const c = checkSync(db);
  assert.equal(c.ok, true);
  assert.match(c.detail, /example-org\/payments/);
});

test("whose problem it is: access is the customer's; rate limits, outages and our own app key aren't", () => {
  const k = (m: string, s: number, r?: string) => health.problemKind(new GitHubError(m, s, r));
  assert.equal(k("GitHub API 404: Not Found", 404), "access");
  assert.equal(k("GitHub App API 404: Not Found", 404), "access");
  assert.equal(k("GitHub App API 401: bad JWT", 401), "error");
  assert.ok(!needsReconnect("GitHub App API 401: bad JWT"));
  assert.equal(k("GitHub rate limit reached", 403, "2026-12-28T10:00:00Z"), "error");
  assert.equal(k("GitHub API 403: You have exceeded a secondary rate limit", 403), "error");
  assert.equal(k("GitHub API 500", 500), "error");
  assert.equal(health.problemKind(new Error("network")), "error");
});

test("the owner gets one email for all their repositories; failures are retried later; outages send nothing", async () => {
  const two = connect(2, "catalogue");
  const t0 = Date.parse("2026-12-28T08:00:00Z");
  const stop = (id: number, kind: "access" | "error" = "access") => { for (let i = 0; i < 3; i++) health.recordSyncProblem(db, id, kind, "x", new Date(t0)); };
  stop(repo.id, "error");
  assert.equal((await health.notifyStoppedSyncs(db, { now: t0, cfg })).emailed, 0);
  db.exec(`DELETE FROM repository_sync_problems`);
  stop(repo.id);
  stop(two.id);
  gh.mailDown = true;
  assert.equal((await health.notifyStoppedSyncs(db, { now: t0, cfg })).errors.length, 1);
  gh.mailDown = false;
  assert.equal((await health.notifyStoppedSyncs(db, { now: t0 + HOUR, cfg })).emailed, 0, "waits before trying again");
  assert.deepEqual(await health.notifyStoppedSyncs(db, { now: t0 + 7 * HOUR, cfg }), { emailed: 1, errors: [] });
  assert.equal((await health.notifyStoppedSyncs(db, { now: t0 + 100 * HOUR, cfg })).emailed, 0, "only once");
  assert.equal(gh.mails.length, 1);
  assert.equal(gh.mails[0].to, "olivia@example.com");
  assert.match(gh.mails[0].subject, /2 repositories have stopped syncing/);
  assert.match(gh.mails[0].html, /example-org\/catalogue[\s\S]*example-org\/payments/);
  assert.equal(gh.mails[0].html.match(/href="([^"]*)"/)?.[1], "https://steward.example.com/connect");
  assert.ok(!health.syncStoppedEmail({ name: "<i>", organisation: "<script>", repositories: ["a/b"], connectUrl: "https://x" }).html.includes("<script>"));
});
