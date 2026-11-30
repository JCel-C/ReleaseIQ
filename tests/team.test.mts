// Teams and roles: workspace resolution, role-enforced approvals, per-person counts and read state.
// Simulated GitHub, in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const team = await import("../lib/team");
const gov = await import("../lib/governance/store");
const { listAudit } = await import("../lib/governance/audit");
const n = await import("../lib/notifications");

// ------------------------------------------------------------------ fake GitHub (one repo, one risky open PR)
const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const gh = {
  releases: [{ id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") }],
  commits: [commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [{
    id: 5007, number: 7, title: "feat(auth): rotate session keys, migrate sessions table, new payments API endpoint", body: "Rotates keys. Adds a migration. Exposes a new endpoint.", state: "open", draft: false, user: { login: "maya" },
    head: { ref: "feat/7", sha: "h7" }, base: { ref: "main" }, merge_commit_sha: null, labels: [{ name: "security" }, { name: "database" }, { name: "api" }], html_url: "#",
    created_at: iso("2026-11-26T09:00:00"), updated_at: iso("2026-11-26T10:00:00"), closed_at: null, merged_at: null,
  }],
  prCommits: [commit("b1", "feat(auth): rotate session signing keys", iso("2026-11-26T09:30:00")), commit("b2", "feat(db): migration to add key_version column", iso("2026-11-26T09:40:00")), commit("b3", "feat(api): new payments endpoint", iso("2026-11-26T09:50:00"))],
};
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const page = url.searchParams.get("page");
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && path === "/repos/contoso/payments/pulls/7/commits") return ok(page ? [] : gh.prCommits);
  if (method === "GET" && path === "/repos/contoso/payments/pulls/7") return ok(gh.pulls[0]);
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: `Not Found: ${method} ${path}` }, 404);
}) as typeof fetch;

const db = getDb();
const owner = q.upsertUser(db, { id: 31, login: "sofia", name: "Sofia García", email: null, avatar_url: "" });
q.saveGithubToken(db, owner.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, owner.id, {
  id: 4242, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true,
  default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
});
const sec = q.upsertUser(db, { id: 32, login: "Sam-Sec", name: "Sam", email: null, avatar_url: "" }); // signs in before being added
let pendingRoles: string[] = [];

test("setup: import and score; approvals are requested for several roles", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  gov.syncApprovals(db, owner.id);
  pendingRoles = (db.prepare("SELECT role FROM approvals WHERE user_id = ? AND status = 'pending'").all(owner.id) as { role: string }[]).map((r) => r.role);
  assert.ok(pendingRoles.includes("Engineering lead"));
  assert.ok(pendingRoles.includes("Security"), `roles: ${pendingRoles}`);
});

test("APPROVAL_ROLES covers every role the engine can request", () => {
  const src = readFileSync("lib/engine/narrative.ts", "utf8");
  const engineRoles = new Set([...src.matchAll(/role: "([^"]+)"/g)].map((m) => m[1]));
  assert.ok(engineRoles.size >= 8);
  for (const r of engineRoles) assert.ok((team.APPROVAL_ROLES as readonly string[]).includes(r), `missing role ${r}`);
});

test("the owner holds every role and is admin until roles are assigned", () => {
  const v = team.resolveViewer(db, owner);
  assert.equal(v.id, owner.id);
  assert.equal(v.personId, owner.id);
  assert.equal(v.isOwner, true);
  assert.equal(v.admin, true);
  assert.deepEqual(v.roles, [...team.APPROVAL_ROLES]);
  assert.equal(team.listTeam(db, owner.id).length, 1);
});

test("someone not on any team gets an empty workspace of their own", () => {
  const v = team.resolveViewer(db, sec);
  assert.equal(v.id, sec.id);
  assert.equal(v.isOwner, true);
});

test("adding people: validated, case-insensitive, audited", () => {
  assert.throws(() => team.addMember(db, owner.id, "sofia", { login: "not a login!", roles: [] }), /valid GitHub username/);
  assert.throws(() => team.addMember(db, owner.id, "sofia", { login: "sam-sec", roles: ["Janitor"] }), /Unknown role/);
  assert.throws(() => team.addMember(db, owner.id, "sofia", { login: "SOFIA", roles: [] }), /workspace owner/);
  const m = team.addMember(db, owner.id, "sofia", { login: "@sam-sec", roles: ["Security", "Security"] });
  assert.equal(m.login, "sam-sec");
  assert.deepEqual(m.roles, ["Security"]);
  assert.equal(m.admin, false);
  assert.equal(m.joined, true, "linked to the existing account by username");
  assert.throws(() => team.addMember(db, owner.id, "sofia", { login: "Sam-Sec", roles: [] }), /already on the team/);
  team.addMember(db, owner.id, "sofia", { login: "dana-dba", roles: ["Database owner / DBA", "Data owner"], admin: true });
  const t = team.listTeam(db, owner.id);
  assert.deepEqual(t.map((x) => x.login), ["sofia", "dana-dba", "sam-sec"]);
  assert.equal(t.find((x) => x.login === "dana-dba")!.joined, false);
  assert.ok(listAudit(db, { userId: owner.id, action: "team.member_added" }).length === 2);
});

test("a member works in the owner's workspace with only their roles", () => {
  const v = team.resolveViewer(db, sec);
  assert.equal(v.id, owner.id, "data scope is the owner's workspace");
  assert.equal(v.personId, sec.id);
  assert.equal(v.login, "Sam-Sec", "acts as themselves");
  assert.deepEqual(v.roles, ["Security"]);
  assert.equal(v.admin, false);
  assert.equal(v.isOwner, false);
  assert.equal(v.workspace.ownerLogin, "sofia");
});

test("a member can only decide approvals for roles they hold; decisions are theirs in the audit log", () => {
  const v = team.resolveViewer(db, sec);
  const lead = db.prepare("SELECT id FROM approvals WHERE user_id = ? AND role = 'Engineering lead' AND status = 'pending'").get(owner.id) as { id: number };
  const security = db.prepare("SELECT id FROM approvals WHERE user_id = ? AND role = 'Security' AND status = 'pending'").get(owner.id) as { id: number };
  assert.throws(() => gov.decideApproval(db, v.id, v.login, lead.id, "approved", null, { roles: v.roles }), (e: unknown) => e instanceof gov.GovernanceError && e.status === 403 && /Engineering lead role/.test(e.message));
  const row = gov.decideApproval(db, v.id, v.login, security.id, "approved", "Key rotation reviewed", { roles: v.roles });
  assert.equal(row.status, "approved");
  assert.equal(row.decided_by, "Sam-Sec");
  const ev = listAudit(db, { userId: owner.id, action: "approval.approved" })[0];
  assert.equal(ev.actor, "Sam-Sec");
});

test("counts: pendingForMe follows the viewer's roles", () => {
  const all = gov.governanceSummary(db, owner.id);
  assert.equal(all.pendingForMe, all.pendingApprovals);
  const forSam = gov.governanceSummary(db, owner.id, ["Security"]);
  assert.equal(forSam.pendingForMe, 0, "Sam's only request is decided");
  const leadPending = (db.prepare("SELECT COUNT(*) AS c FROM approvals WHERE user_id = ? AND role = 'Engineering lead' AND status = 'pending'").get(owner.id) as { c: number }).c;
  assert.ok(leadPending >= 1);
  const forLead = gov.governanceSummary(db, owner.id, ["Engineering lead"]);
  assert.equal(forLead.pendingForMe, leadPending);
  assert.ok(forLead.pendingForMe < all.pendingApprovals, "other roles' requests aren't counted");
  assert.ok(all.pendingApprovals >= 1);
});

test("notifications: attention lists only approvals you can give; read state is per person", () => {
  const ownerFeed = n.notificationsFor(db, owner.id, new Date(), { readerId: owner.id, roles: [...team.APPROVAL_ROLES] });
  const samFeed = n.notificationsFor(db, owner.id, new Date(), { readerId: sec.id, roles: ["Security"] });
  assert.ok(ownerFeed.attention.some((x) => /waiting for your approval/.test(x.title)));
  assert.ok(!samFeed.attention.some((x) => x.id.startsWith("approval:")), "Sam has nothing left to approve");
  n.markAllRead(db, sec.id, new Date(Date.now() + 1000));
  assert.equal(n.notificationsFor(db, owner.id, new Date(), { readerId: sec.id, roles: ["Security"] }).unread, 0);
  assert.ok(n.notificationsFor(db, owner.id, new Date(), { readerId: owner.id, roles: [...team.APPROVAL_ROLES] }).unread > 0, "the owner's unread count is untouched");
});

test("changing roles: owner's own roles, admin flags, and owner protections", () => {
  const ownerRow = team.updateMember(db, owner.id, "sofia", 0, { roles: ["Engineering lead", "Change Advisory Board"] });
  assert.deepEqual(ownerRow.roles, ["Engineering lead", "Change Advisory Board"]);
  assert.equal(ownerRow.isOwner, true);
  assert.deepEqual(team.resolveViewer(db, owner).roles, ["Engineering lead", "Change Advisory Board"]);
  assert.equal(team.resolveViewer(db, owner).admin, true);
  assert.throws(() => team.updateMember(db, owner.id, "sofia", ownerRow.id, { admin: false }), /always an admin/);
  assert.throws(() => team.removeMember(db, owner.id, "sofia", ownerRow.id), /can't be removed/);

  const sam = team.listTeam(db, owner.id).find((m) => m.login === "sam-sec")!;
  const up = team.updateMember(db, owner.id, "sofia", sam.id, { roles: ["Security", "API owner"], admin: true });
  assert.deepEqual(up.roles, ["Security", "API owner"]);
  assert.equal(up.admin, true);
  assert.equal(team.resolveViewer(db, sec).admin, true);
  const ev = listAudit(db, { userId: owner.id, action: "team.member_updated" })[0];
  assert.match(ev.summary, /sam-sec: added API owner; made admin/);

  const holders = team.roleHolders(db, owner.id);
  assert.deepEqual(holders["Security"], ["sam-sec"]);
  assert.deepEqual(holders["Engineering lead"], ["sofia"]);
});

test("removing someone ends their access on the next request", () => {
  const sam = team.listTeam(db, owner.id).find((m) => m.login === "sam-sec")!;
  team.removeMember(db, owner.id, "sofia", sam.id);
  const v = team.resolveViewer(db, sec);
  assert.equal(v.id, sec.id, "back to their own (empty) workspace");
  assert.equal(listAudit(db, { userId: owner.id, action: "team.member_removed" }).length, 1);
});

test("someone with their own repositories stays in their own workspace", () => {
  const other = q.upsertUser(db, { id: 33, login: "rita", name: null, email: null, avatar_url: "" });
  q.connectRepository(db, other.id, { id: 777, name: "ledger", full_name: "rita/ledger", owner: { login: "rita" }, description: null, private: false, default_branch: "main", language: null, html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
  team.addMember(db, owner.id, "sofia", { login: "rita", roles: ["Security"] });
  assert.equal(team.resolveViewer(db, other).id, other.id);
});
