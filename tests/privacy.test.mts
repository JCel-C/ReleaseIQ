// Customers' data rights: the data export (everything, no secrets, verifiable manifest) and
// organisation deletion (owner confirms, grace period with read-only, cancel, then everything
// deleted, outside services told, audit events erased while the chain still verifies).
// In-memory SQLite, fake GitHub and Stripe: no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://releaseiq.example.test";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
process.env.PLATFORM_ADMINS = "ops-admin";
delete process.env.ALERT_WEBHOOK_URL;

const iso = (d: string) => `${d}Z`;
const data = (repo: string, n: number) => ({
  releases: [{ id: n * 10 + 1, tag_name: "v1.0.0", name: "v1.0.0", body: `${repo} first release, documented and tested in staging.`, draft: false, prerelease: false, target_commitish: "main", author: { login: "dev" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") }],
  pulls: [{ id: n * 100, number: n, title: `${repo}: add retries`, body: "With tests.", state: "open", draft: false, user: { login: "dev" }, head: { ref: "feat/x", sha: `h${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-15T09:00:00"), updated_at: iso("2026-11-16T10:00:00"), closed_at: null, merged_at: null }],
  commits: [{ sha: `${n}c0`.padStart(40, "0"), html_url: "#", commit: { message: "chore: init", author: { name: "dev", email: "dev@acme.test", date: iso("2026-11-05T10:00:00") }, committer: { date: iso("2026-11-05T10:00:00") } }, author: { login: "dev" }, parents: [{ sha: "p" }] }],
});
const gh: Record<string, ReturnType<typeof data>> = { "acme/payments": data("payments", 3), "globex/ledger": data("ledger", 4) };
const calls: { method: string; url: string }[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? "GET";
  calls.push({ method, url: url.href });
  const ok = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url.host === "api.stripe.com") return ok({ id: "sub_1", status: "active" });
  if (method === "DELETE" && url.pathname.includes("/hooks/")) return ok(null, 204);
  const m = url.pathname.match(/^\/repos\/(\w+\/\w+)\/(pulls|commits|releases)$/);
  if (method === "GET" && m && gh[m[1]]) return ok(url.searchParams.get("page") ? [] : gh[m[1]][m[2] as "pulls"]);
  const pr = url.pathname.match(/^\/repos\/(\w+\/\w+)\/pulls\/(\d+)$/);
  if (pr && gh[pr[1]]) return ok({ ...gh[pr[1]].pulls[0], additions: 10, deletions: 2, changed_files: 1 });
  if (url.pathname.endsWith("/hooks")) return ok(method === "POST" ? { id: 77, config: { url: "x" }, events: [], active: true } : [{ id: 77, config: { url: "https://releaseiq.example.test/api/webhooks/github" } }], method === "POST" ? 201 : 200);
  return ok(url.pathname.match(/\/(files|commits|reviews)$/) ? [] : { message: "Not Found" }, url.pathname.match(/\/(files|commits|reviews)$/) ? 200 : 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const org = await import("../lib/org");
const team = await import("../lib/team");
const live = await import("../lib/live/sync");
const { savePolicySetting } = await import("../lib/governance/store");
const { audit, listAudit, verifyAuditChain } = await import("../lib/governance/audit");
const { readZip } = await import("../lib/delivery/zip");
const privacy = await import("../lib/privacy");
const { SCOPED_TABLES, UNSCOPED_TABLES } = await import("../lib/privacy/scope");
const { stripeConfig } = await import("../lib/billing/stripe");

const db = getDb();
const NOW = new Date("2026-12-07T09:00:00Z");
const stripe = stripeConfig({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_PRICE_TEAM: "price_t" });
const acme = q.upsertUser(db, { id: 3101, login: "acme-owner", name: "Acme Owner", email: "owner@acme.test", avatar_url: "" });
const globex = q.upsertUser(db, { id: 3102, login: "globex-owner", name: null, email: null, avatar_url: "" });
for (const u of [acme, globex]) q.saveGithubToken(db, u.id, encrypt("gho_secret_token"), "bearer", "repo");
const connect = (u: { id: number }, full: string, id: number) => q.connectRepository(db, u.id, { id, name: full.split("/")[1], full_name: full, owner: { login: full.split("/")[0] }, description: null, private: true, default_branch: "main", language: null, html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

const acmeOrg = org.createOrg(db, acme.id, acme.login, { name: "Acme Bank" }, NOW);
org.createOrg(db, globex.id, globex.login, { name: "Globex" }, NOW);
org.platformUpdate(db, acmeOrg.id, "ops-admin", { plan: "business" }, NOW);
const acmeRepo = connect(acme, "acme/payments", 501);
const globexRepo = connect(globex, "globex/ledger", 502);
db.prepare(`INSERT INTO repository_webhooks (repository_id, hook_id, url, status, updated_at) VALUES (?, 77, 'x', 'active', '')`).run(acmeRepo.id);
await live.syncRepository(acmeRepo.id, { reason: "manual" }, db);
await live.syncRepository(globexRepo.id, { reason: "manual" }, db);
savePolicySetting(db, acme.id, acme.login, "max-risk", "block", { max: 60 });
// A member who has signed in (own user row, MFA set up), and one who is also a platform admin.
team.addMember(db, acme.id, acme.login, { login: "acme-dev", roles: [] });
const dev = q.upsertUser(db, { id: 3103, login: "acme-dev", name: "Dev", email: "dev@acme.test", avatar_url: "" });
db.prepare(`UPDATE team_members SET user_id = ? WHERE login = 'acme-dev'`).run(dev.id);
db.prepare(`INSERT INTO user_mfa (user_id, secret_enc, created_at) VALUES (?, 'enc:totp-secret', '')`).run(dev.id);
team.addMember(db, acme.id, acme.login, { login: "ops-admin", roles: [] });
const ops = q.upsertUser(db, { id: 3104, login: "ops-admin", name: null, email: null, avatar_url: "" });
db.prepare(`UPDATE team_members SET user_id = ? WHERE login = 'ops-admin'`).run(ops.id);
db.prepare(`INSERT INTO work_item_connectors (user_id, kind, base_url, username, secret_enc, projects, created_by, created_at) VALUES (?, 'jira', 'https://acme.atlassian.net', 'bot', 'enc:jira-token', '[]', 'acme-owner', '')`).run(acme.id);
db.prepare(`INSERT INTO org_billing (org_id, customer_id, subscription_id, plan, status, updated_at) VALUES (?, 'cus_1', 'sub_1', 'business', 'active', '')`).run(acmeOrg.id);
audit(db, { userId: globex.id, actor: globex.login, action: "test.after", summary: "Globex event recorded after Acme's" });
const globexAuditBefore = listAudit(db, { userId: globex.id, limit: 1000 }).length;

test("every table with a workspace column is covered by the deletion scope (or explicitly platform-wide)", () => {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]).map((t) => t.name);
  const covered = new Set([...SCOPED_TABLES.map((t) => t.table), ...UNSCOPED_TABLES]);
  assert.deepEqual(tables.filter((t) => !covered.has(t)), [], "add new tables to lib/privacy/scope.ts");
});

test("export: everything the organisation has, nothing of another's, no secrets, verifiable manifest", () => {
  const r = privacy.exportOrganisation(db, acme.id, acme.login, { now: NOW });
  assert.equal(r.filename, "releasesteward-acme-bank-2026-12-07.zip");
  const files = new Map(readZip(r.zip).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  for (const f of ["README.txt", "manifest.json", "audit-log.csv", "data/organizations.json", "data/pull_requests.json", "data/release_assessments.json", "data/policies.json", "data/team_members.json"]) assert.ok(files.has(f), f);
  assert.ok(!files.has("data/sessions.json") && !files.has("data/user_mfa.json") && !files.has("data/github_accounts.json"), "sign-in state isn't exported");
  const all = [...files.values()].join("\n");
  assert.ok(!all.includes("gho_secret_token") && !all.includes("enc:jira-token") && !all.includes("secret_enc"), "no secrets");
  assert.ok(!all.includes("globex"), "nothing from another organisation");
  assert.equal(JSON.parse(files.get("data/repositories.json")!)[0].full_name, "acme/payments");
  assert.ok(JSON.parse(files.get("data/pull_requests.json")!).length >= 1);
  assert.equal(JSON.parse(files.get("data/users.json")!).length, 3, "owner and the two members who signed in");
  const manifest = JSON.parse(files.get("manifest.json")!) as { files: { path: string; sha256: string }[]; counts: Record<string, number> };
  for (const f of manifest.files) assert.equal(createHash("sha256").update(files.get(f.path)!).digest("hex"), f.sha256, f.path);
  assert.match(files.get("audit-log.csv")!.split("\n")[0], /^id,at,actor,action/);
  assert.ok(listAudit(db, { userId: acme.id, action: "organisation.exported" }).length === 1);
});

test("deletion needs the exact name, makes the organisation read-only, stops renewal, and can be cancelled", async () => {
  await assert.rejects(privacy.requestDeletion(db, acme.id, acme.login, { confirmName: "acme bank" }, { now: NOW, stripe }), /exactly/);
  calls.length = 0;
  const d = await privacy.requestDeletion(db, acme.id, acme.login, { confirmName: "Acme Bank" }, { now: NOW, stripe });
  assert.equal(d.deleteAfter, "2026-12-21T09:00:00.000Z", "14 days");
  assert.ok(calls.some((c) => c.method === "POST" && c.url.endsWith("/v1/subscriptions/sub_1")), "Stripe told not to renew");
  const s = org.orgState(db, acme.id, NOW)!.state;
  assert.equal(s.readOnly, true);
  assert.match(s.reason!, /will be deleted on 21 December 2026/);
  await assert.rejects(privacy.requestDeletion(db, acme.id, acme.login, { confirmName: "Acme Bank" }, { now: NOW, stripe }), /already scheduled/);
  await privacy.cancelDeletion(db, acme.id, acme.login, { now: NOW, stripe });
  assert.equal(org.orgState(db, acme.id, NOW)!.state.readOnly, false);
  assert.deepEqual((await privacy.runDueDeletions(db, { now: new Date("2027-01-30T00:00:00Z"), stripe })).length, 0, "a cancelled deletion never runs");
});

test("nothing happens before the grace period ends; then everything is deleted and outside services are told", async () => {
  await privacy.requestDeletion(db, acme.id, acme.login, { confirmName: "Acme Bank" }, { now: NOW, stripe });
  assert.equal((await privacy.runDueDeletions(db, { now: new Date("2026-12-20T09:00:00Z"), stripe })).length, 0);
  calls.length = 0;
  const [r] = await privacy.runDueDeletions(db, { now: new Date("2026-12-21T09:15:00Z"), stripe });
  assert.ok(r.auditErased > 5);
  assert.deepEqual(r.warnings, []);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/repos/acme/payments/hooks/77")), "GitHub webhook removed");
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/v1/subscriptions/sub_1")), "subscription ended");
  for (const t of SCOPED_TABLES) {
    const n = (db.prepare(`SELECT COUNT(*) AS n FROM ${t.table} WHERE ${t.where}`).get(...Array((t.where.match(/\?/g) ?? []).length).fill(acme.id)) as { n: number }).n;
    assert.equal(n, 0, `${t.table} still has Acme rows`);
  }
  assert.equal(db.prepare(`SELECT 1 FROM users WHERE id IN (?, ?)`).get(acme.id, dev.id), undefined, "the owner and the member are gone (MFA with them)");
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM user_mfa WHERE user_id = ?`).get(dev.id)!.n, 0);
  assert.ok(db.prepare(`SELECT 1 FROM users WHERE id = ?`).get(ops.id), "a platform admin who was a member keeps their account");
  assert.equal(org.orgOf(db, acme.id), null);
  const done = privacy.listDeletions(db)[0];
  assert.ok(done.completedAt && done.requestedBy === null, "the record of the deletion keeps no one's name");
});

test("the other organisation is untouched and the audit chain still verifies", async () => {
  assert.equal(listAudit(db, { userId: globex.id, limit: 1000 }).length, globexAuditBefore);
  assert.ok(db.prepare(`SELECT 1 FROM repositories WHERE user_id = ?`).get(globex.id));
  assert.equal(org.orgState(db, globex.id, NOW)!.state.readOnly, false);
  const v = verifyAuditChain(db);
  assert.equal(v.ok, true, v.reason);
  assert.ok(v.erased > 5);
  // New events chain on correctly after the erasure.
  audit(db, { userId: globex.id, actor: globex.login, action: "test.later", summary: "after the deletion" });
  assert.equal(verifyAuditChain(db).ok, true);
});

test("tampering with the erased links is detected", () => {
  const first = db.prepare(`SELECT event_id, hash FROM audit_erasures ORDER BY event_id LIMIT 1`).get() as { event_id: number; hash: string };
  db.prepare(`DELETE FROM audit_erasures WHERE event_id = ?`).run(first.event_id);
  assert.equal(verifyAuditChain(db).ok, false, "removing a link breaks the chain");
  db.prepare(`INSERT INTO audit_erasures (event_id, prev_hash, hash, deletion_id) SELECT ?, prev_hash, ?, deletion_id FROM audit_erasures ORDER BY event_id LIMIT 1`).run(first.event_id, first.hash);
  // Restored with the wrong prev_hash: still caught.
  assert.equal(verifyAuditChain(db).ok, false);
});

test("platform admins can delete straight away (e.g. a contract ended)", async () => {
  const gOrg = org.orgOf(db, globex.id)!;
  const d = await privacy.requestDeletion(db, globex.id, "ops-admin", { confirmName: "Globex", graceDays: 0, byPlatform: true }, { now: NOW, stripe });
  const r = await privacy.purgeOrganisation(db, d.id, "Release Steward (ops-admin)", { now: NOW, stripe });
  assert.equal(r.orgId, gOrg.id);
  assert.equal(org.orgOf(db, globex.id), null);
});
