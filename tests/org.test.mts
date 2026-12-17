// Organisations on a hosted Release Steward: self-service sign-up with a trial, plans and limits,
// read-only when the trial ends or the platform suspends an organisation, the platform console,
// and isolation (one organisation never sees another's data). In-memory SQLite, fake GitHub.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://releaseiq.example.test";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
// The fixtures start a 14-day trial on 2 December; pin "now" inside it so the tests don't expire with the calendar.
mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T10:00:00Z") });
process.env.PLATFORM_ADMINS = "JCel-C, ops@nodesandnotions.com";

const iso = (d: string) => `${d}Z`;
const data = (repo: string, n: number) => ({
  releases: [{ id: n * 10 + 1, tag_name: "v1.0.0", name: "v1.0.0", body: `${repo} first release, documented and tested in staging.`, draft: false, prerelease: false, target_commitish: "main", author: { login: "dev" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") }],
  pulls: [{ id: n * 100, number: n, title: `${repo}: add retries`, body: "With tests.", state: "open", draft: false, user: { login: "dev" }, head: { ref: "feat/x", sha: `h${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-15T09:00:00"), updated_at: iso("2026-11-16T10:00:00"), closed_at: null, merged_at: null }],
  commits: [{ sha: `${n}c0`.padStart(40, "0"), html_url: "#", commit: { message: "chore: init", author: { name: "dev", email: "", date: iso("2026-11-05T10:00:00") }, committer: { date: iso("2026-11-05T10:00:00") } }, author: { login: "dev" }, parents: [{ sha: "p" }] }],
});
const gh: Record<string, ReturnType<typeof data>> = { "acme/payments": data("payments", 3), "globex/ledger": data("ledger", 4) };
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const m = url.pathname.match(/^\/repos\/(\w+\/\w+)\/(pulls|commits|releases)$/);
  if ((init?.method ?? "GET") === "GET" && m && gh[m[1]]) return ok(url.searchParams.get("page") ? [] : gh[m[1]][m[2] as "pulls"]);
  const pr = url.pathname.match(/^\/repos\/(\w+\/\w+)\/pulls\/(\d+)$/);
  if (pr && gh[pr[1]]) return ok({ ...gh[pr[1]].pulls[0], additions: 10, deletions: 2, changed_files: 1 });
  if (url.pathname.endsWith("/hooks")) return ok(init?.method === "POST" ? { id: 1, config: { url: "x" }, events: [], active: true } : [], init?.method === "POST" ? 201 : 200);
  return ok(url.pathname.endsWith("/files") || url.pathname.endsWith("/commits") || url.pathname.endsWith("/reviews") ? [] : { message: "Not Found" }, url.pathname.match(/\/(files|commits|reviews)$/) ? 200 : 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const org = await import("../lib/org");
const team = await import("../lib/team");
const live = await import("../lib/live/sync");
const views = await import("../lib/live/views");
const { listSubjects } = await import("../lib/governance/store");
const { listAudit } = await import("../lib/governance/audit");
const { serviceInventory } = await import("../lib/services");

const db = getDb();
const NOW = new Date("2026-12-02T09:00:00Z");
const acme = q.upsertUser(db, { id: 1101, login: "acme-owner", name: "Acme Owner", email: null, avatar_url: "" });
const globex = q.upsertUser(db, { id: 1102, login: "globex-owner", name: null, email: null, avatar_url: "" });
const legacy = q.upsertUser(db, { id: 1103, login: "JCel-C", name: null, email: null, avatar_url: "" });
for (const u of [acme, globex, legacy]) q.saveGithubToken(db, u.id, encrypt("gho_test"), "bearer", "repo");
const connect = (u: { id: number }, full: string, id: number) => q.connectRepository(db, u.id, { id, name: full.split("/")[1], full_name: full, owner: { login: full.split("/")[0] }, description: null, private: true, default_branch: "main", language: null, html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

// ------------------------------------------------------------------ pure plan state
test("plan state: trial countdown, read-only after the trial or when suspended, limits left", () => {
  const base = { id: 1, ownerUserId: 1, name: "A", slug: "a", plan: "trial" as const, status: "active" as const, trialEndsAt: "2026-12-05T09:00:00.000Z", requestedPlan: null, requestedBy: null, requestedAt: null, createdAt: "" };
  const s = org.stateOf(base, { repositories: 2, members: 5 }, NOW);
  assert.deepEqual([s.trialDaysLeft, s.readOnly, s.canAddRepositories, s.canAddMembers], [3, false, 1, 0]);
  const ended = org.stateOf(base, { repositories: 0, members: 1 }, new Date("2026-12-06T00:00:00Z"));
  assert.deepEqual([ended.trialEnded, ended.readOnly], [true, true]);
  assert.match(ended.reason!, /free trial has ended/);
  const susp = org.stateOf({ ...base, plan: "business", status: "suspended" }, { repositories: 0, members: 1 }, NOW);
  assert.deepEqual([susp.trialDaysLeft, susp.readOnly], [null, true]);
  assert.match(susp.reason!, /suspended/);
  const ent = org.stateOf({ ...base, plan: "enterprise" }, { repositories: 900, members: 900 }, NOW);
  assert.deepEqual([ent.canAddRepositories, ent.canAddMembers, ent.readOnly], [null, null, false]);
});

// ------------------------------------------------------------------ sign-up
test("self-service sign-up creates the organisation with a 14-day trial", () => {
  assert.throws(() => org.createOrg(db, acme.id, "acme-owner", { name: " " }, NOW), /organisation's name/);
  const o = org.createOrg(db, acme.id, "acme-owner", { name: "  Acme   Bank " }, NOW);
  assert.deepEqual([o.name, o.slug, o.plan, o.status, o.trialEndsAt], ["Acme Bank", "acme-bank", "trial", "active", "2026-12-16T09:00:00.000Z"]);
  assert.throws(() => org.createOrg(db, acme.id, "acme-owner", { name: "Again" }, NOW), /already have/);
  assert.equal(org.createOrg(db, globex.id, "globex-owner", { name: "Acme Bank" }, NOW).slug, "acme-bank-2", "slugs are unique");
  assert.match(listAudit(db, { userId: acme.id, action: "organisation.created" })[0].summary, /Acme Bank with a 14-day free trial/);
});

test("a team member can't sign up a second organisation of their own", () => {
  team.addMember(db, acme.id, "acme-owner", { login: "acme-dev", roles: [] });
  const dev = q.upsertUser(db, { id: 1104, login: "acme-dev", name: null, email: null, avatar_url: "" });
  assert.throws(() => org.createOrg(db, dev.id, "acme-dev", { name: "Side project" }, NOW), /already a member/);
});

test("workspaces from before organisations get one automatically, named after the owner", () => {
  connect(legacy, "jcel/releaseiq", 5103);
  const o = org.ensureOrg(db, legacy.id, NOW)!;
  assert.deepEqual([o.name, o.plan], ["JCel-C", "trial"]);
  assert.equal(org.ensureOrg(db, q.upsertUser(db, { id: 1199, login: "nobody", name: null, email: null, avatar_url: "" }).id, NOW), null, "no repositories, no organisation yet");
});

// ------------------------------------------------------------------ limits
test("plan limits: repositories and people", () => {
  connect(acme, "acme/payments", 5101);
  connect(acme, "acme/web", 5104);
  org.assertCanAddRepositories(db, acme.id, 1, NOW);
  assert.throws(() => org.assertCanAddRepositories(db, acme.id, 2, NOW), (e: Error & { status?: number }) => /Free trial plan allows 3 repositories and you have 2\. You can connect 1 more/.test(e.message) && e.status === 402);
  for (const l of ["a1", "a2", "a3"]) team.addMember(db, acme.id, "acme-owner", { login: `acme-${l}`, roles: [] });
  assert.equal(org.usageOf(db, acme.id).members, 5, "owner + 4");
  assert.throws(() => team.addMember(db, acme.id, "acme-owner", { login: "acme-a4", roles: [] }), /allows 5 people and your team is full/);
  org.platformUpdate(db, org.orgOf(db, acme.id)!.id, "JCel-C", { plan: "team" }, NOW);
  team.addMember(db, acme.id, "acme-owner", { login: "acme-a4", roles: [] });
  org.assertCanAddRepositories(db, acme.id, 8, NOW);
});

test("when the trial ends the organisation can read but not change anything, and syncs pause", async () => {
  connect(globex, "globex/ledger", 5102);
  const repo = views.repositoriesOf(db, globex.id)[0];
  assert.equal((await live.syncRepository(repo.id, { reason: "manual" }, db)).status, "succeeded");
  const later = new Date("2026-12-20T00:00:00Z");
  assert.throws(() => org.assertCanChange(db, globex.id, later), /free trial has ended/);
  db.prepare("UPDATE organizations SET trial_ends_at = '2026-12-01T00:00:00.000Z' WHERE owner_user_id = ?").run(globex.id);
  const s = await live.syncRepository(repo.id, { reason: "schedule" }, db);
  assert.deepEqual([s.status, /trial has ended/.test(s.error ?? "")], ["skipped", true]);
  assert.ok(views.releaseItems(db, globex.id).length > 0, "data stays readable");
  assert.throws(() => team.addMember(db, globex.id, "globex-owner", { login: "g1", roles: [] }), /trial has ended/);
});

test("platform console: only PLATFORM_ADMINS; extend a trial, change plan, suspend and reactivate", () => {
  assert.equal(org.isPlatformAdmin("jcel-c"), true);
  assert.equal(org.isPlatformAdmin("OPS@nodesandnotions.com"), true);
  assert.equal(org.isPlatformAdmin("acme-owner"), false);
  const g = org.orgOf(db, globex.id)!;
  org.requestPlan(db, globex.id, "globex-owner", "business");
  assert.equal(org.listOrgs(db, NOW).find((o) => o.id === g.id)!.requestedPlan, "business");
  org.platformUpdate(db, g.id, "JCel-C", { extendTrialDays: 7 }, NOW);
  assert.equal(org.orgOf(db, globex.id)!.trialEndsAt, "2026-12-09T09:00:00.000Z", "from today when already ended");
  org.platformUpdate(db, g.id, "JCel-C", { plan: "business" }, NOW);
  assert.deepEqual([org.orgOf(db, globex.id)!.plan, org.orgOf(db, globex.id)!.requestedPlan], ["business", null], "granting the requested plan clears the request");
  org.platformUpdate(db, g.id, "JCel-C", { status: "suspended" }, NOW);
  assert.throws(() => org.assertCanChange(db, globex.id, NOW), /suspended/);
  org.platformUpdate(db, g.id, "JCel-C", { status: "active" }, NOW);
  org.assertCanChange(db, globex.id, NOW);
  const log = listAudit(db, { userId: globex.id, action: "organisation.platform_changed" }).map((e) => e.summary);
  assert.ok(log.some((s) => /Release Steward suspended/.test(s)) && log.some((s) => /plan set to Business/.test(s)));
  assert.equal(listAudit(db, { userId: acme.id, action: "organisation.platform_changed" }).filter((e) => /Business/.test(e.summary)).length, 0, "logged in the right organisation only");
  const list = org.listOrgs(db, NOW);
  assert.deepEqual(list.map((o) => o.name).sort(), ["Acme Bank", "Acme Bank", "JCel-C"]);
  assert.ok(list.every((o) => typeof o.usage.repositories === "number"));
});

// ------------------------------------------------------------------ isolation
test("isolation: one organisation never sees another's repositories, changes, approvals, audit or services", async () => {
  const repo = views.repositoriesOf(db, acme.id).find((r) => r.full_name === "acme/payments")!;
  assert.equal((await live.syncRepository(repo.id, { reason: "manual" }, db)).status, "succeeded");
  const names = (xs: { repository?: string; full_name?: string }[]) => [...new Set(xs.map((x) => x.repository ?? x.full_name))];
  assert.ok(names(views.releaseItems(db, acme.id)).every((n) => n!.startsWith("acme/")));
  assert.ok(names(views.releaseItems(db, globex.id)).every((n) => n!.startsWith("globex/")));
  assert.ok(names(views.prItems(db, acme.id, "all")).every((n) => n!.startsWith("acme/")));
  assert.ok(listSubjects(db, globex.id, { includeClosed: true }).every((s) => s.repository.startsWith("globex/")));
  assert.ok(serviceInventory(db, acme.id).services.every((s) => s.repository?.startsWith("acme/")));
  const acmeRepoIds = new Set(views.repositoriesOf(db, acme.id).map((r) => r.id));
  assert.ok(listAudit(db, { userId: globex.id, limit: 1000 }).every((e) => e.repository_id === null || !acmeRepoIds.has(e.repository_id)));
  assert.ok(team.listTeam(db, globex.id).every((m) => !m.login.startsWith("acme-")));
  // the same GitHub repository connected by two organisations stays two separate records
  connect(globex, "acme/payments", 5101);
  assert.equal(views.releaseItems(db, globex.id).filter((r) => r.repository === "acme/payments").length, 0, "nothing imported for globex yet");
});
