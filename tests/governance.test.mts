// Governance tests: policies, approvals, hash-chained audit log, delivery integration. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { assessPullRequest } = await import("../lib/engine/pr");
const pol = await import("../lib/governance/policies");
const gov = await import("../lib/governance/store");
const aud = await import("../lib/governance/audit");
const live = await import("../lib/live/sync");
const d = await import("../lib/delivery");

const commit = (sha: string, message: string, date: string, login = "maya") => ({ sha: sha.padStart(40, "0"), commit: { message, author: { name: login, date }, committer: { date } }, author: { login }, parents: [{ sha: "p" }] });
const prInput = (title: string, msgs: string[], labels: string[] = [], body = "Implements the change with tests, behind a feature flag.") => ({
  repository: { fullName: "contoso/payments", defaultBranch: "main" },
  pr: { number: 21, title, body, draft: false, user: { login: "maya" }, labels: labels.map((name) => ({ name })), head: { ref: "feat/x", sha: "h" }, base: { ref: "main" }, created_at: "2026-11-24T09:00:00Z", updated_at: "2026-11-24T11:00:00Z" },
  commits: msgs.map((m, i) => commit(`c${i}`, m, "2026-11-24T10:00:00Z")),
  latestRelease: { tag_name: "v1.4.0", name: "v1.4.0", published_at: "2026-11-20T10:00:00Z", created_at: "2026-11-20T10:00:00Z" },
  priorCommits: [commit("p1", "chore: older work", "2026-11-10T10:00:00Z")],
});

const db = getDb();
const user = q.upsertUser(db, { id: 31, login: "sofia", name: "Sofia García", email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 32, login: "eve", name: null, email: null, avatar_url: "" });
const repo = q.connectRepository(db, user.id, { id: 777, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

const auth = assessPullRequest(prInput("feat(auth): rotate session signing keys", ["feat(auth): rotate session signing keys", "test: key rotation tests"], ["security"]) as never);
const pr = { number: 21, title: "feat(auth): rotate session signing keys", author: "maya", htmlUrl: "#", headSha: "h", prUpdatedAt: "2026-11-24T11:00:00Z" };
live.savePrAssessment(db, repo.id, pr, auth);

test("policy catalogue: modes map rule results to outcomes; settings are clamped", () => {
  const g = pol.evaluatePolicies({ assessment: auth, kind: "pr" });
  assert.equal(g.results.length, pol.POLICIES.length);
  assert.equal(g.results.find((r) => r.key === "approvals-complete")!.outcome, "na"); // no approval tracking (PR Action)
  assert.equal(g.results.find((r) => r.key === "deploy-window")!.outcome, "na");
  const strict = pol.resolveSettings([{ key: "max-risk", mode: "block", params: { max: 5 } }]);
  assert.equal(strict.find((s) => s.key === "max-risk")!.params.max, 10); // clamped to min 10
  const blocked = pol.evaluatePolicies({ assessment: auth, kind: "pr" }, pol.resolveSettings([{ key: "max-risk", mode: "block", params: { max: 10 } }]));
  assert.equal(blocked.status, "Blocked");
  assert.equal(blocked.results.find((r) => r.key === "max-risk")!.outcome, "blocked");
  const warned = pol.evaluatePolicies({ assessment: auth, kind: "pr" }, pol.resolveSettings([{ key: "max-risk", mode: "warn", params: { max: 10 } }]));
  assert.equal(warned.results.find((r) => r.key === "max-risk")!.outcome, "warning");
  const off = pol.evaluatePolicies({ assessment: auth, kind: "pr" }, pol.resolveSettings([{ key: "max-risk", mode: "off", params: { max: 10 } }]));
  assert.equal(off.results.find((r) => r.key === "max-risk")!.outcome, "off");
});

test("approvals: one request per required role, idempotent, audited", () => {
  const first = gov.syncApprovals(db, user.id);
  const roles = auth.narrative.deploymentStrategy.approvals.map((r) => r.role);
  assert.ok(roles.includes("Security"));
  assert.equal(first.requested, roles.length);
  assert.equal(gov.syncApprovals(db, user.id).requested, 0);
  const rows = gov.approvalsForSubject(db, user.id, "pr", repo.id, 21);
  assert.deepEqual(rows.map((r) => r.status), roles.map(() => "pending"));
  assert.ok(aud.listAudit(db, { userId: user.id, action: "approval.requested" }).length === 1);
  const g = gov.governanceFor(db, user.id, { type: "pr", repositoryId: repo.id, ref: 21, author: "maya", assessment: auth });
  assert.equal(g.gate.results.find((r) => r.key === "approvals-complete")!.outcome, "action");
  assert.equal(g.gate.status, "Needs action");
});

test("decisions: reject needs a reason, decisions are final, other users can't decide", () => {
  const rows = gov.approvalsForSubject(db, user.id, "pr", repo.id, 21);
  assert.throws(() => gov.decideApproval(db, user.id, "sofia", rows[0].id, "rejected", "  "), /reason is required/);
  assert.throws(() => gov.decideApproval(db, other.id, "eve", rows[0].id, "approved", null), /not found/);
  const a = gov.decideApproval(db, user.id, "sofia", rows[0].id, "approved", "Checked the rollout plan");
  assert.equal(a.status, "approved");
  assert.equal(a.decided_by, "sofia");
  assert.throws(() => gov.decideApproval(db, user.id, "sofia", rows[0].id, "approved", null), /already approved/);
  const ev = aud.listAudit(db, { userId: user.id, action: "approval.approved" })[0];
  assert.match(ev.summary, /Approved as .*Checked the rollout plan/);
});

test("all approvals given by someone other than the author → gate passes the approval policies", () => {
  for (const r of gov.approvalsForSubject(db, user.id, "pr", repo.id, 21).filter((x) => x.status === "pending")) gov.decideApproval(db, user.id, "sofia", r.id, "approved", null);
  const g = gov.governanceFor(db, user.id, { type: "pr", repositoryId: repo.id, ref: 21, author: "maya", assessment: auth });
  assert.equal(g.gate.results.find((r) => r.key === "approvals-complete")!.outcome, "pass");
  assert.equal(g.gate.results.find((r) => r.key === "segregation-of-duties")!.outcome, "pass");
  assert.equal(g.gate.results.find((r) => r.key === "rollback-plan")!.outcome, "pass");
  // The same approvals, but the approver is the author → segregation of duties is flagged
  const self = gov.governanceFor(db, user.id, { type: "pr", repositoryId: repo.id, ref: 21, author: "sofia", assessment: auth });
  assert.equal(self.gate.results.find((r) => r.key === "segregation-of-duties")!.outcome, "warning");
});

test("re-assessment (new input hash) supersedes the old approvals and requests new ones", () => {
  const changed = assessPullRequest(prInput("feat(auth): rotate session signing keys + DB migration", ["feat(auth): rotate keys", "feat(db): migration to add key_version column"], ["security"]) as never);
  assert.notEqual(changed.inputHash, auth.inputHash);
  live.savePrAssessment(db, repo.id, { ...pr, prUpdatedAt: "2026-11-25T09:00:00Z" }, changed);
  const r = gov.syncApprovals(db, user.id);
  assert.ok(r.requested > 0);
  const rows = gov.approvalsForSubject(db, user.id, "pr", repo.id, 21);
  const current = rows.filter((x) => x.input_hash === changed.inputHash);
  assert.ok(current.every((x) => x.status === "pending"));
  assert.ok(current.some((x) => x.role === "Database owner / DBA"));
  assert.ok(rows.filter((x) => x.input_hash === auth.inputHash).every((x) => x.status === "approved")); // history kept, not current
  const g = gov.governanceFor(db, user.id, { type: "pr", repositoryId: repo.id, ref: 21, author: "maya", assessment: changed });
  assert.equal(g.gate.results.find((x) => x.key === "approvals-complete")!.outcome, "action");
});

test("closed PR: its pending requests are superseded; summary counts pending approvals and gates", () => {
  const before = gov.governanceSummary(db, user.id);
  assert.ok(before.pendingApprovals > 0);
  assert.equal(before.openChanges, 1);
  db.prepare("UPDATE pr_assessments SET state = 'merged' WHERE repository_id = ? AND number = 21").run(repo.id);
  gov.syncApprovals(db, user.id);
  const after = gov.governanceSummary(db, user.id);
  assert.equal(after.pendingApprovals, 0);
  assert.equal(after.openChanges, 0);
  db.prepare("UPDATE pr_assessments SET state = 'open' WHERE repository_id = ? AND number = 21").run(repo.id);
});

test("policy settings: saved per user, audited, and applied to the gate", () => {
  gov.savePolicySetting(db, user.id, "sofia", "max-risk", "block", { max: 10 });
  assert.equal(gov.getPolicySettings(db, user.id).find((s) => s.key === "max-risk")!.params.max, 10);
  assert.equal(gov.getPolicySettings(db, other.id).find((s) => s.key === "max-risk")!.params.max, 70); // other user unaffected
  const ev = aud.listAudit(db, { userId: user.id, action: "policy.updated" })[0];
  assert.match(ev.summary, /maximum risk score 70 → 10/);
  const s = gov.governanceSummary(db, user.id);
  assert.equal(s.gates.Blocked, 1);
  assert.ok(s.violations["max-risk"].blocked === 1);
  gov.savePolicySetting(db, user.id, "sofia", "max-risk", "block", { max: 70 });
});

test("delivery documents carry the recorded approvals and the policy gate", () => {
  const changed = JSON.parse((db.prepare("SELECT content FROM pr_assessments WHERE number = 21").get() as { content: string }).content);
  const rows = gov.approvalsForSubject(db, user.id, "pr", repo.id, 21).filter((x) => x.input_hash === changed.inputHash);
  gov.decideApproval(db, user.id, "sofia", rows.find((r) => r.role === "Security")!.id, "approved", "Pen-test evidence attached");
  const governance = gov.deliveryGovernance(db, user.id, { type: "pr", repositoryId: repo.id, ref: 21, author: "maya", assessment: changed });
  const ctx = { assessment: changed, repository: "contoso/payments", generatedAt: "2026-11-30T08:00:00.000Z", governance };
  const cab = d.renderCabPacket(ctx).markdown;
  assert.match(cab, /\| Security \| .* \| sofia \| Approved \| 2026-.* \| Pen-test evidence attached \|/);
  assert.match(cab, /## 8a\. Policy gate: Needs action/);
  assert.match(cab, /Required approvals complete \| block \| Action needed/);
  assert.match(d.renderPrComment(ctx), /\*\*Policy gate: Needs action\*\*/);
  const files = new Map(d.readZip(d.buildEvidencePack(ctx).zip).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  assert.ok(files.get("approvals.csv")!.includes("Pen-test evidence attached"));
  assert.ok(files.get("policy-results.csv")!.startsWith("policy_key,"));
  assert.equal(JSON.parse(files.get("manifest.json")!).policyGate, "Needs action");
  // Without governance (the PR Action): gate under default policies, empty sign-off table
  assert.match(d.renderCabPacket({ ...ctx, governance: undefined }).markdown, /To be completed by the approvers/);
});

test("audit log: hash chain verifies, and detects edits and deletions", () => {
  const v = aud.verifyAuditChain(db);
  assert.ok(v.ok, v.reason);
  assert.ok(v.checked >= 5);
  const victim = aud.listAudit(db, { userId: user.id, action: "approval.approved" }).at(-1)!;
  db.prepare("UPDATE audit_events SET summary = 'Approved by someone else' WHERE id = ?").run(victim.id);
  const edited = aud.verifyAuditChain(db);
  assert.equal(edited.ok, false);
  assert.equal(edited.brokenAt, victim.id);
  assert.match(edited.reason!, /altered/);
  db.prepare("UPDATE audit_events SET summary = ? WHERE id = ?").run(victim.summary, victim.id);
  assert.ok(aud.verifyAuditChain(db).ok);
  const first = (db.prepare("SELECT id FROM audit_events ORDER BY id LIMIT 1").get() as { id: number }).id;
  db.prepare("DELETE FROM audit_events WHERE id = ?").run(first + 1);
  const deleted = aud.verifyAuditChain(db);
  assert.equal(deleted.ok, false);
  assert.equal(deleted.brokenAt, first + 2);
  assert.match(deleted.reason!, /removed or altered/);
});
