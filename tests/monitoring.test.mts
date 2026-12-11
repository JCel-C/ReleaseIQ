// Monitoring: scrubbing, fingerprints and grouping, alert formats per webhook, throttling,
// health-check state changes (with blip tolerance and recovery), heartbeat, the browser endpoint.
// In-memory SQLite, fake fetch. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
process.env.BACKUP_INTERVAL_HOURS = "0";

const errors = await import("../lib/monitoring/errors");
const alerts = await import("../lib/monitoring/alerts");
const checks = await import("../lib/monitoring/checks");
const { getDb } = await import("../lib/db");
const db = getDb();
const T = Date.parse("2026-12-07T12:00:00Z");

type Call = { url: string; body: unknown };
function fakeFetch(status = 200) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response("ok", { status });
  }) as typeof fetch;
  return { f, calls };
}

// ------------------------------------------------------------------ errors
test("scrub removes tokens, keys, JWTs, emails and secrets in URLs", () => {
  const s = errors.scrub("ghp_abcdefghijklmnopqrstuvwxyz123456 sk_live_abcdefgh1234 whsec_abcdefgh123 Bearer abcdefghijklmnop12 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefgh thandi@contoso.com /cb?code=xyz&state=abc&ok=1");
  assert.equal(s, "[token] [key] [key] Bearer [redacted] [jwt] [email] /cb?code=[redacted]&state=[redacted]&ok=1");
});

test("routes lose ids and query strings", () => {
  assert.equal(errors.normaliseRoute("/releases/live-42?tab=x"), "/releases/live-:id");
  assert.equal(errors.normaliseRoute("/releases/pr-3-118"), "/releases/pr-:id");
  assert.equal(errors.normaliseRoute("POST /api/team/12/reset-mfa"), "POST /api/team/:id/reset-mfa");
  assert.equal(errors.normaliseRoute(null), null);
});

test("the same bug groups into one row; a different one doesn't", () => {
  const stack = "Error: x\n    at loadRelease (/app/.next/server/chunks/12.js:4:10)\n    at node:internal/process";
  const a = errors.recordError(db, { source: "server", message: "Release 41 not found", stack, route: "/releases/live-41" }, T);
  const b = errors.recordError(db, { source: "server", message: "Release 97 not found", stack, route: "/releases/live-97" }, T + 1000);
  assert.equal(a.isNew, true);
  assert.equal(b.isNew, false);
  assert.equal(b.group.id, a.group.id);
  assert.equal(b.group.count, 2);
  const c = errors.recordError(db, { source: "client", message: "Release 41 not found", stack, route: "/releases/live-41" }, T);
  assert.notEqual(c.group.id, a.group.id, "browser and server errors are kept apart");
  assert.equal(errors.recentErrorCount(db, 10, T + 2000), 3);
});

test("a resolved error that comes back reopens (worth a new alert)", () => {
  const g = errors.recordError(db, { source: "server", message: "Boom", route: "/x" }, T);
  errors.resolveErrorGroup(db, g.group.id, "owner", T + 1);
  assert.equal(errors.listErrorGroups(db).some((x) => x.id === g.group.id), false, "resolved ones are hidden");
  const again = errors.recordError(db, { source: "server", message: "Boom", route: "/x" }, T + 2);
  assert.deepEqual([again.isNew, again.reopened, again.group.resolvedAt], [false, true, null]);
});

test("stored messages are scrubbed", () => {
  const r = errors.recordError(db, { source: "server", message: "GitHub said 401 for token ghp_abcdefghijklmnopqrstuvwxyz123456 (user a@b.co)" }, T);
  assert.doesNotMatch(r.group.message, /ghp_|a@b\.co/);
});

// ------------------------------------------------------------------ alerts
test("alert bodies match each webhook's format", () => {
  const a = { key: "k", title: "Backups is failing", text: "No backup since yesterday", severity: "critical" as const, url: "https://riq.example.com/platform#monitoring" };
  assert.equal(alerts.webhookKind("https://hooks.slack.com/services/T/B/x"), "slack");
  assert.match(String((alerts.formatAlert("https://hooks.slack.com/services/T/B/x", a) as { text: string }).text), /^\*🔴 Release Steward: Backups is failing\*\nNo backup since yesterday\n<https:\/\/riq\.example\.com\/platform#monitoring\|Open the platform console>$/);
  assert.match(String((alerts.formatAlert("https://discord.com/api/webhooks/1/x", a) as { content: string }).content), /^\*\*🔴 Release Steward/);
  const teams = alerts.formatAlert("https://prod-12.westeurope.logic.azure.com/workflows/x", a) as { attachments: { contentType: string; content: { body: { text: string }[] } }[] };
  assert.equal(teams.attachments[0].contentType, "application/vnd.microsoft.card.adaptive");
  assert.equal(teams.attachments[0].content.body[1].text, "No backup since yesterday");
  assert.equal(alerts.webhookKind("https://contoso.webhook.office.com/webhookb2/x"), "teams");
  assert.equal((alerts.formatAlert("https://example.com/hook", a) as { severity: string }).severity, "critical");
});

test("alerts are throttled per key, skipped when not configured, and never throw", async () => {
  delete process.env.ALERT_WEBHOOK_URL;
  const none = await alerts.sendAlert(db, { key: "t1", title: "x", text: "y", severity: "info" }, { now: T });
  assert.deepEqual(none, { sent: false, reason: "not-configured" });

  process.env.ALERT_WEBHOOK_URL = "https://hooks.slack.com/services/T/B/x";
  const { f, calls } = fakeFetch();
  assert.equal((await alerts.sendAlert(db, { key: "t1", title: "x", text: "y", severity: "info" }, { now: T, fetch: f })).sent, true);
  assert.equal((await alerts.sendAlert(db, { key: "t1", title: "x", text: "y", severity: "info" }, { now: T + 60_000, fetch: f })).reason, "throttled");
  assert.equal((await alerts.sendAlert(db, { key: "t1", title: "x", text: "y", severity: "info" }, { now: T + 61 * 60_000, fetch: f })).sent, true, "after an hour");
  assert.equal((await alerts.sendAlert(db, { key: "t2", title: "x", text: "y", severity: "info" }, { now: T + 60_000, fetch: f })).sent, true, "other keys aren't throttled");
  assert.equal(calls.length, 3);

  const broken = (async () => { throw new Error("network down"); }) as unknown as typeof fetch;
  assert.deepEqual(await alerts.sendAlert(db, { key: "t3", title: "x", text: "y", severity: "info" }, { now: T, fetch: broken }), { sent: false, reason: "failed" });
});

// ------------------------------------------------------------------ checks
test("a check alerts once when it starts failing (after blips), stays quiet, then sends a recovery", async () => {
  process.env.ALERT_WEBHOOK_URL = "https://hooks.slack.com/services/T/B/x";
  const { f, calls } = fakeFetch();
  const fail = { key: "tunnel", label: "Public URL", ok: false, detail: "can't be reached", severity: "critical" as const, failAfter: 2 };
  const ok = { ...fail, ok: true, detail: "answers" };
  assert.equal(await checks.applyCheck(db, ok, { now: T, fetch: f }), "ok");
  assert.equal(await checks.applyCheck(db, fail, { now: T + 1, fetch: f }), "pending", "one failure is a blip");
  assert.equal(calls.length, 0);
  assert.equal(await checks.applyCheck(db, fail, { now: T + 2, fetch: f }), "started-failing");
  assert.equal(await checks.applyCheck(db, fail, { now: T + 3, fetch: f }), "still-failing");
  assert.equal(calls.length, 1);
  assert.match((calls[0].body as { text: string }).text, /🔴 Release Steward: Public URL is failing\*\ncan't be reached/);
  assert.equal(checks.checkStates(db).find((c) => c.key === "tunnel")?.state, "failing");
  assert.equal(await checks.applyCheck(db, ok, { now: T + 4, fetch: f }), "recovered");
  assert.match((calls[1].body as { text: string }).text, /✅ Release Steward: Public URL recovered/);
  // a blip after recovery starts the count again
  assert.equal(await checks.applyCheck(db, fail, { now: T + 5, fetch: f }), "pending");
});

test("sync check: only repositories whose last 3 syncs all failed", () => {
  db.exec(`INSERT INTO users (id, github_id, login) VALUES (900, 900, 'owner')`);
  db.exec(`INSERT INTO repositories (id, user_id, github_id, owner, name, full_name, html_url) VALUES (1, 900, 11, 'acme', 'pay', 'acme/pay', 'https://github.com/acme/pay'), (2, 900, 12, 'acme', 'web', 'acme/web', 'https://github.com/acme/web')`);
  const run = (repo: number, status: string, err: string | null = null) => db.prepare(`INSERT INTO sync_runs (repository_id, status, scope, error) VALUES (?, ?, '{}', ?)`).run(repo, status, err);
  run(1, "failed", "GitHub is unavailable (502)"); run(1, "failed", "GitHub is unavailable (502)"); run(1, "failed", "GitHub is unavailable (502)");
  run(2, "failed"); run(2, "succeeded"); run(2, "failed");
  const r = checks.checkSync(db);
  assert.equal(r.ok, false);
  assert.match(r.detail, /acme\/pay \(GitHub is unavailable \(502\)\)/);
  assert.doesNotMatch(r.detail, /acme\/web/);
});

test("sync check: a customer's revoked GitHub access is listed but doesn't fail the check", () => {
  const db2 = db;
  db2.exec(`DELETE FROM sync_runs`);
  db2.exec(`INSERT INTO users (id, github_id, login) VALUES (901, 901, 'test-bot')`);
  db2.exec(`INSERT INTO repositories (id, user_id, github_id, owner, name, full_name, html_url) VALUES (3, 901, 13, 'test-bot', 'repo-1', 'test-bot/repo-1', '#')`);
  const run = (repo: number, status: string, err: string | null = null) => db2.prepare(`INSERT INTO sync_runs (repository_id, status, scope, error) VALUES (?, ?, '{}', ?)`).run(repo, status, err);
  for (let i = 0; i < 3; i++) run(3, "failed", "GitHub token is invalid or was revoked. Please reconnect GitHub.");
  run(1, "succeeded");
  const r = checks.checkSync(db2);
  assert.equal(r.ok, true);
  assert.match(r.detail, /1 repository waits for test-bot to reconnect GitHub \(test-bot\/repo-1\)/);
  assert.equal(checks.needsReconnect("Bad credentials"), true);
  assert.equal(checks.needsReconnect("GitHub is unavailable (502)"), false);
  // a real platform failure still fails the check, and the reconnect note is kept
  for (let i = 0; i < 3; i++) run(1, "failed", "GitHub is unavailable (502)");
  const r2 = checks.checkSync(db2);
  assert.equal(r2.ok, false);
  assert.match(r2.detail, /acme\/pay.*Also: 1 repository waits for test-bot/);
});

test("error spike check uses ERROR_SPIKE_THRESHOLD", () => {
  process.env.ERROR_SPIKE_THRESHOLD = "3";
  for (let i = 0; i < 3; i++) errors.recordError(db, { source: "client", message: `spike ${i}` }, T + 10 * 3600_000);
  assert.equal(checks.checkErrors(db, T + 10 * 3600_000 + 1000).ok, false);
  assert.equal(checks.checkErrors(db, T + 11 * 3600_000).ok, true, "10-minute window");
  delete process.env.ERROR_SPIKE_THRESHOLD;
});

test("heartbeat pings HEARTBEAT_URL; off when not set", async () => {
  delete process.env.HEARTBEAT_URL;
  assert.equal(await checks.heartbeat(fakeFetch().f), null);
  process.env.HEARTBEAT_URL = "https://hc-ping.com/abc";
  const { f, calls } = fakeFetch();
  assert.equal(await checks.heartbeat(f), true);
  assert.equal(calls[0].url, "https://hc-ping.com/abc");
  assert.equal(await checks.heartbeat(fakeFetch(500).f), false);
});

test("browser error endpoint records a scrubbed client error and rejects junk", async () => {
  delete process.env.ALERT_WEBHOOK_URL; // no network in tests: the new-error alert only logs
  const { POST } = await import("../app/api/monitoring/errors/route");
  const req = (body: string) => new Request("http://x/api/monitoring/errors", { method: "POST", body, headers: { "cf-connecting-ip": "203.0.113.200" } });
  assert.equal((await POST(req(JSON.stringify({ message: "Cannot read properties of undefined (reading 'risk')", route: "/releases/live-5", stack: "TypeError: x\n    at Card (app.js:1:2)" })))).status, 204);
  const g = errors.listErrorGroups(db).find((x) => x.source === "client" && x.message.startsWith("Cannot read"));
  assert.equal(g?.route, "/releases/live-:id");
  assert.equal((await POST(req("not json"))).status, 400);
  assert.equal((await POST(req(JSON.stringify({ message: "" })))).status, 400);
  assert.equal((await POST(req("x".repeat(20_000)))).status, 413);
});

test("hosting: the platform console explains settings for Azure or the desktop", async () => {
  const { hostingOf, howToSet, machineName } = await import("../lib/hosting");
  assert.equal(hostingOf({ RELEASEIQ_HOSTING: "azure" }), "azure");
  assert.equal(hostingOf({ RELEASEIQ_HOSTING: " Azure " }), "azure");
  assert.equal(hostingOf({}), "desktop");
  assert.match(howToSet("HEARTBEAT_URL", "azure"), /^Add HEARTBEAT_URL to Key Vault .*set-secrets\.ps1.*redeploy/);
  assert.doesNotMatch(howToSet("HEARTBEAT_URL", "azure"), /env\.local/);
  assert.equal(howToSet("HEARTBEAT_URL", "desktop"), "Set HEARTBEAT_URL in .env.local, then restart");
  assert.equal(machineName("azure"), "the server");
  const fs = await import("node:fs");
  assert.match(fs.readFileSync("deploy/azure/compose.yml", "utf8"), /RELEASEIQ_HOSTING: azure/);
});
