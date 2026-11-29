// Release Memory tests. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";

const { compareFeatures, findSimilar, historicalInsight, WEIGHTS } = await import("../lib/memory/similarity");
const { inferOutcome } = await import("../lib/memory/outcomes");
const { demoMemory } = await import("../lib/memory/demo");

const F = (o: Record<string, unknown> = {}) => ({ service: "payments-api", categories: { migration: 2, payments: 5 }, riskRules: ["risk.change.migration", "risk.change.payments"], components: ["db", "settlement"], commits: 40, pulls: 8, authors: 3, semverBump: "minor", riskScore: 60, weekend: false, ...o });

test("similarity: weights sum to 1; identical = 1; symmetric; explanations name shared traits", () => {
  assert.equal(Math.round(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) * 1000) / 1000, 1);
  assert.equal(compareFeatures(F(), F()).similarity, 1);
  const a = F(), b = F({ service: "ledger-core", categories: { migration: 1, performance: 2 }, riskRules: ["risk.change.migration", "risk.change.performance"], commits: 10, riskScore: 40 });
  assert.equal(compareFeatures(a, b).similarity, compareFeatures(b, a).similarity);
  const c = compareFeatures(a, b);
  assert.ok(c.similarity > 0 && c.similarity < 1);
  assert.ok(c.shared.includes("database migrations"));
  assert.ok(c.diffs.some((d) => /only this release has payments changes/.test(d)));
});

test("findSimilar: ranks, filters by threshold, excludes self and later releases", () => {
  const target = F();
  const res = findSimilar(target, demoMemory, { limit: 3, before: "2026-11-01T00:00:00Z" });
  assert.equal(res[0].entry.tag, "v4.7.0"); // migration + payments on payments-api
  assert.ok(res.every((r) => r.entry.publishedAt < "2026-11-01T00:00:00Z"));
  assert.ok(res.every((r, i) => i === 0 || res[i - 1].similarity >= r.similarity));
  assert.equal(findSimilar(target, demoMemory, { excludeReleaseId: "pay-470" }).some((r) => r.entry.releaseId === "pay-470"), false);
  assert.equal(findSimilar(F({ service: "x", categories: {}, riskRules: [], components: ["zzz"], semverBump: "patch", commits: 900, riskScore: 0 }), demoMemory, { minSimilarity: 0.9 }).length, 0);
});

test("historicalInsight: Laplace-smoothed rate vs baseline, lessons from incidents", () => {
  const sim = findSimilar(F(), demoMemory, { limit: 5 });
  const ins = historicalInsight(sim, demoMemory);
  const known = sim.filter((s) => s.entry.outcome);
  const bad = known.filter((s) => ["degraded", "hotfixed", "rolled_back", "incident"].includes(s.entry.outcome!.status));
  assert.equal(ins.similarWithOutcome, known.length);
  assert.equal(ins.badAmongSimilar, bad.length);
  assert.equal(ins.similarBadRate, Math.round(((bad.length + 1) / (known.length + 2)) * 100) / 100);
  assert.ok(ins.lessons.some((l) => l.startsWith("INC-1043")));
  assert.match(ins.statement, /similar past releases with a known outcome had problems/);
  assert.equal(historicalInsight([], demoMemory).statement, "No sufficiently similar past releases in memory yet.");
});

test("inferOutcome: revert of our PRs → rolled back; quick patch/hotfix → hotfixed; 7 quiet days → success; too early → null", () => {
  const base = { tag: "v1.2.0", publishedAt: "2026-11-01T10:00:00Z", attributedPulls: [{ number: 7, title: "Add ledger partitioning" }], dataUntil: "2026-11-29T00:00:00Z" };
  assert.equal(inferOutcome({ ...base, next: { tag: "v1.2.1", publishedAt: "2026-11-01T20:00:00Z", changeTexts: ['Revert "Add ledger partitioning (#7)"'] } })?.status, "rolled_back");
  const hf = inferOutcome({ ...base, next: { tag: "v1.2.1", publishedAt: "2026-11-02T09:00:00Z", changeTexts: ["fix: tidy logs"] } })!;
  assert.deepEqual([hf.status, hf.confidence], ["hotfixed", 0.5]); // patch bump within 72h, no explicit hotfix words
  assert.equal(inferOutcome({ ...base, next: { tag: "v1.3.0", publishedAt: "2026-11-15T09:00:00Z", changeTexts: ["feat: x"] } })?.status, "success");
  assert.equal(inferOutcome({ ...base, publishedAt: "2026-11-26T10:00:00Z", next: null }), null);
});

// ------------------------------------------------------------ DB end to end
const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const engine = await import("../lib/engine");
const mem = await import("../lib/memory/store");
const db = getDb();
const user = q.upsertUser(db, { id: 3, login: "m", name: null, email: null, avatar_url: "" });
const repo = q.connectRepository(db, user.id, { id: 77, name: "payments-api", full_name: "contoso/payments-api", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
let gid = 0;
const rel = (tag: string, at: string) => q.upsertRelease(db, repo.id, { id: ++gid, tag_name: tag, name: tag, body: "Release notes with enough detail for the change record.", draft: false, prerelease: false, target_commitish: "main", author: null, html_url: "#", created_at: at, published_at: at });
const pr = (n: number, title: string, at: string, body = "Implements the change described in the linked ticket.") => {
  q.upsertPull(db, repo.id, { id: ++gid, number: n, title, body, state: "closed", draft: false, user: { login: "maya" }, head: { ref: `f/${n}` }, base: { ref: "main" }, merge_commit_sha: `m${n}`.padEnd(40, "0"), labels: [], html_url: "#", created_at: at.replace("T10", "T08"), updated_at: at, closed_at: at, merged_at: at });
  q.upsertCommit(db, repo.id, { sha: `m${n}`.padEnd(40, "0"), html_url: "#", commit: { message: `${title} (#${n})`, author: { name: "maya", email: "", date: at }, committer: { date: at } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
};
const rid = (tag: string) => (db.prepare("SELECT id FROM releases WHERE tag_name = ? AND repository_id = ?").get(tag, repo.id) as { id: number }).id;

rel("v1.0.0", "2026-09-01T10:00:00Z");
pr(1, "feat(settlement): migrate ledger_entries schema for payouts", "2026-09-10T10:00:00Z");
rel("v1.1.0", "2026-09-15T10:00:00Z");
pr(2, 'Revert "feat(settlement): migrate ledger_entries schema for payouts (#1)"', "2026-09-15T18:00:00Z");
rel("v1.1.1", "2026-09-16T09:00:00Z");
pr(3, "feat(refunds): idempotency keys for refunds", "2026-10-01T10:00:00Z");
rel("v1.2.0", "2026-10-10T10:00:00Z");
pr(4, "feat(settlement): add payout ledger migration with expand/contract", "2026-11-20T10:00:00Z");
rel("v1.3.0", "2026-11-25T10:00:00Z");

test("assessRepository captures memory for every release and infers outcomes", () => {
  const r = engine.assessRepository(db, repo.id);
  assert.equal(r.assessed, 5);
  const m = mem.listMemory(db, user.id);
  assert.equal(m.length, 5);
  const by = (t: string) => m.find((x) => x.tag === t)!;
  assert.equal(by("v1.1.0").outcome?.status, "rolled_back"); // v1.1.1 reverts #1
  assert.equal(by("v1.1.0").outcome?.source, "inferred");
  assert.equal(by("v1.1.1").outcome?.status, "success");
  assert.equal(by("v1.3.0").outcome, null); // only 4 days of data after it
  assert.ok(by("v1.3.0").features.riskRules.includes("risk.change.migration"));
  assert.equal(by("v1.3.0").service, "payments-api");
});

test("decision snapshot is frozen; the fingerprint follows new data", () => {
  const before = mem.getMemory(db, user.id, rid("v1.3.0"))!;
  pr(5, "fix(auth): rotate session tokens", "2026-11-24T10:00:00Z"); // lands inside v1.3.0's window
  engine.assessRepository(db, repo.id);
  const after = mem.getMemory(db, user.id, rid("v1.3.0"))!;
  assert.deepEqual(after.decision, before.decision);
  assert.ok(after.features.riskRules.includes("risk.change.auth") && !before.features.riskRules.includes("risk.change.auth"));
});

test("manual outcomes win over inference; incidents link to releases", () => {
  mem.setOutcome(db, rid("v1.2.0"), { status: "incident", notes: "Refund duplicates", userId: user.id });
  engine.assessRepository(db, repo.id, { force: true });
  const o = mem.getMemory(db, user.id, rid("v1.2.0"))!.outcome!;
  assert.deepEqual([o.status, o.source, o.confidence], ["incident", "manual", 1]);
  mem.createIncident(db, user.id, { externalRef: "INC-2001", title: "Duplicate refunds", severity: "SEV2", startedAt: "2026-10-10T12:00:00Z", customerImpactMinutes: 30, summary: "Idempotency keys weren't enforced on retries." }, [{ releaseId: rid("v1.2.0"), relation: "caused" }]);
  mem.createIncident(db, user.id, { externalRef: "INC-2001", title: "Duplicate refunds (updated)", severity: "SEV1", startedAt: "2026-10-10T12:00:00Z" }, []); // upsert by ref
  const inc = mem.listIncidents(db, user.id);
  assert.equal(inc.length, 1);
  assert.equal(inc[0].severity, "SEV1");
  assert.equal(mem.getMemory(db, user.id, rid("v1.2.0"))!.incidents[0].externalRef, "INC-2001");
});

test("similar releases: v1.3.0 matches the earlier migration release that was rolled back, and only looks backwards", () => {
  const res = mem.similarForRelease(db, user.id, rid("v1.3.0"))!;
  assert.equal(res.origin, "github");
  assert.equal(res.similar[0].entry.tag, "v1.1.0");
  assert.ok(res.similar[0].sharedTraits.some((t) => /database migrations/.test(t)));
  assert.ok(res.similar.every((s) => s.entry.publishedAt < "2026-11-25T10:00:00Z"));
  assert.match(res.insight.statement, /v1\.1\.0 was rolled back/);
  const first = mem.similarForRelease(db, user.id, rid("v1.0.0"))!;
  assert.equal(first.similar.length, 0); // nothing earlier
  const cmp = mem.compareReleases(db, user.id, rid("v1.3.0"), rid("v1.1.0"))!;
  assert.ok(cmp.similarity > 0.5 && cmp.sharedTraits.includes("database migrations"));
});

test("deleting the repository removes memory, outcomes and incident links", () => {
  const id = rid("v1.2.0");
  q.deleteRepository(db, user.id, repo.id);
  assert.equal(mem.listMemory(db, user.id).length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM release_outcomes WHERE release_id = ?").get(id)!.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM incident_releases WHERE release_id = ?").get(id)!.n, 0);
  assert.equal(mem.listIncidents(db, user.id).length, 1); // the incident record itself is kept
});
