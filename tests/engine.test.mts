// Release Intelligence Engine tests. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const engine = await import("../lib/engine");

const db = getDb();
const user = q.upsertUser(db, { id: 7, login: "sofia", name: null, email: null, avatar_url: "" });

let seq = 0;
function repo(name: string) {
  return q.connectRepository(db, user.id, {
    id: 1000 + ++seq, name, full_name: `contoso/${name}`, owner: { login: "contoso" }, description: null, private: true,
    default_branch: "main", language: "TypeScript", html_url: `https://github.com/contoso/${name}`, pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
  });
}
let gid = 0;
function release(repoId: number, tag: string, publishedAt: string, body = "Release notes describing the changes in some detail for auditors.", extra: Partial<{ draft: boolean; prerelease: boolean }> = {}) {
  q.upsertRelease(db, repoId, { id: ++gid, tag_name: tag, name: tag, body, draft: !!extra.draft, prerelease: !!extra.prerelease, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: publishedAt, published_at: publishedAt });
}
function pr(repoId: number, n: number, title: string, mergedAt: string, o: Partial<{ body: string; labels: string[]; author: string; createdAt: string; base: string; head: string }> = {}) {
  q.upsertPull(db, repoId, {
    id: ++gid, number: n, title, body: o.body ?? "This PR implements the change described in the linked ticket, with tests.", state: "closed", draft: false,
    user: { login: o.author ?? "maya" }, head: { ref: o.head ?? `feat/${n}` }, base: { ref: o.base ?? "main" }, merge_commit_sha: `m${repoId}x${n}`.padEnd(40, "0"),
    labels: (o.labels ?? []).map((name) => ({ name })), html_url: "#", created_at: o.createdAt ?? shift(mergedAt, -26), updated_at: mergedAt, closed_at: mergedAt, merged_at: mergedAt,
  });
  if ((o.base ?? "main") === "main") commit(repoId, `m${repoId}x${n}`.padEnd(40, "0"), `${title} (#${n})`, mergedAt, o.author ?? "maya"); // only default-branch commits are imported
}
function commit(repoId: number, sha: string, message: string, at: string, author = "maya") {
  q.upsertCommit(db, repoId, { sha, html_url: "#", commit: { message, author: { name: author, email: "", date: at }, committer: { date: at } }, author: { login: author }, parents: [{ sha: "p" }] });
}
const shift = (iso: string, hours: number) => new Date(new Date(iso).getTime() + hours * 3600_000).toISOString().replace(".000", "");
const relId = (repoId: number, tag: string) => (db.prepare("SELECT id FROM releases WHERE repository_id = ? AND tag_name = ?").get(repoId, tag) as { id: number }).id;
const assess = (repoId: number, tag: string) => engine.assessRelease(engine.buildContext(db, repoId, relId(repoId, tag)));
const keys = (a: { explanations: { key: string }[] }) => a.explanations.map((e) => e.key);

// ---------------------------------------------------------------- fixtures
// A: risky payments release (migration + Stripe upgrade + auth), Friday 19:00 UTC, with direct commits
const A = repo("payments-api");
commit(A.id, "a0".padEnd(40, "0"), "chore: initial import", "2026-10-01T09:00:00Z", "lerato");
release(A.id, "v4.11.0", "2026-11-18T10:00:00Z");
pr(A.id, 101, "feat(settlement): multi-currency settlement engine", "2026-11-20T10:00:00Z", { labels: ["payments"] });
pr(A.id, 102, "feat(db): migrate ledger_entries to partitioned table", "2026-11-21T10:00:00Z", { labels: ["database"] });
pr(A.id, 103, "chore(deps): upgrade stripe-node 14 → 16", "2026-11-24T11:00:00Z");
pr(A.id, 104, "fix(auth): rotate session tokens on refund approval", "2026-11-25T09:00:00Z", { createdAt: "2026-11-25T08:40:00Z", body: "" });
pr(A.id, 105, "feat(fx): FX rate cache with 5-min TTL behind feature flag", "2026-11-26T10:00:00Z", { author: "newdev" });
commit(A.id, "d1".padEnd(40, "0"), "hotfix payout retries", "2026-11-26T15:00:00Z", "thabo");
commit(A.id, "d2".padEnd(40, "0"), "update config for settlement batch", "2026-11-26T16:00:00Z", "thabo");
release(A.id, "v4.12.0", "2026-11-27T19:00:00Z", "");

// B: tiny docs/patch release, Tuesday 10:00 UTC
const B = repo("design-docs");
release(B.id, "v1.4.0", "2026-11-10T10:00:00Z");
pr(B.id, 201, "docs: clarify token naming in README", "2026-11-12T09:00:00Z");
pr(B.id, 202, "test: add unit tests for the date helpers", "2026-11-13T09:00:00Z");
release(B.id, "v1.4.1", "2026-11-17T10:00:00Z");

// C: destructive + breaking major
const C = repo("ledger-core");
release(C.id, "v5.3.0", "2026-11-02T10:00:00Z");
pr(C.id, 301, "feat(api)!: drop column legacy_amount and rename table postings", "2026-11-10T10:00:00Z", { body: "BREAKING CHANGE: postings API response format changes. Migration drops legacy_amount." });
release(C.id, "v6.0.0", "2026-11-11T10:00:00Z");

// ---------------------------------------------------------------- tests
test("attribution: only PRs/commits between previous and current release, into the default branch", () => {
  pr(A.id, 99, "feat: shipped in v4.11.0", "2026-11-15T10:00:00Z");
  pr(A.id, 106, "feat: lands after v4.12.0", "2026-11-28T10:00:00Z");
  pr(A.id, 107, "feat: merged into a release branch", "2026-11-22T10:00:00Z", { base: "release/4.11" });
  const ctx = engine.buildContext(db, A.id, relId(A.id, "v4.12.0"));
  assert.deepEqual(ctx.pulls.map((p) => p.number), [101, 102, 103, 104, 105]);
  assert.equal(ctx.previous?.tagName, "v4.11.0");
  assert.equal(ctx.commits.length, 7); // 5 squash commits + 2 direct commits
});

test("risky payments release: High risk, explainable drivers, Delay for Friday-evening timing", () => {
  const a = assess(A.id, "v4.12.0");
  assert.ok(a.risk.score >= 55, `risk ${a.risk.score}`);
  for (const k of ["risk.change.migration", "risk.change.payments", "risk.change.auth", "risk.change.dependency", "risk.timing.weekend", "risk.timing.hours", "risk.process.fast_merge", "risk.people.first_time", "risk.notes.missing", "risk.mitigation.flags", "risk.stability.hotfix"]) {
    assert.ok(keys(a).includes(k), `missing ${k}`);
  }
  assert.equal(a.recommendation.decision, "Delay");
  assert.ok(a.recommendation.conditions.some((c) => /down-migration/.test(c)));
  assert.ok(a.recommendation.conditions.some((c) => /reconciliation/.test(c)));
  assert.equal(a.businessImpact.level, "Critical");
  assert.ok(["High", "Very high"].includes(a.rollback.level), a.rollback.level);
  assert.match(a.rollback.strategy, /down-migration/);
  assert.match(a.summary, /^v4\.12\.0 \(minor release\) ships 5 merged PRs and 7 commits/);
  const mig = a.explanations.find((e) => e.key === "risk.change.migration")!;
  assert.deepEqual(mig.evidence.map((e) => e.ref), ["#102"]);
});

test("every dimension score equals the clamped sum of its explanations", () => {
  for (const [r, t] of [[A, "v4.12.0"], [B, "v1.4.1"], [C, "v6.0.0"]] as const) {
    const a = assess(r.id, t);
    const sum = (d: string) => a.explanations.filter((e) => e.dimension === d).reduce((s, e) => s + e.points, 0);
    assert.equal(a.risk.score, Math.max(1, Math.min(100, Math.round(sum("risk")))));
    assert.equal(a.confidence.score, Math.max(5, Math.min(100, Math.round(sum("confidence")))));
    assert.equal(a.businessImpact.score, Math.max(0, Math.min(100, Math.round(sum("business_impact")))));
    assert.equal(a.technicalImpact.score, Math.max(0, Math.min(100, Math.round(sum("technical_impact")))));
    assert.equal(a.blastRadius.score, Math.max(0, Math.min(100, Math.round(sum("blast_radius")))));
    assert.equal(a.rollback.score, Math.max(0, Math.min(100, Math.round(sum("rollback")))));
    assert.ok(a.explanations.some((e) => e.dimension === "recommendation"));
    for (const e of a.explanations) assert.ok(e.rationale.length > 10, e.key);
  }
});

test("small docs/test patch: Low risk and Approve", () => {
  const a = assess(B.id, "v1.4.1");
  assert.equal(a.risk.level, "Low", `risk ${a.risk.score}`);
  assert.equal(a.recommendation.decision, "Approve");
  assert.deepEqual(a.recommendation.conditions, []);
  assert.ok(keys(a).includes("risk.mitigation.small"));
  assert.ok(!keys(a).includes("risk.change.auth"), "docs-only change mentioning 'token' is not an auth change");
  assert.equal(a.signals.semverBump, "patch");
});

test("destructive + breaking major: Block", () => {
  const a = assess(C.id, "v6.0.0");
  assert.equal(a.recommendation.decision, "Block");
  assert.ok(keys(a).includes("rec.block.destructive_breaking") || keys(a).includes("rec.block.risk"));
  assert.ok(keys(a).includes("risk.breaking"));
  assert.equal(a.signals.semverBump, "major");
  assert.match(a.blastRadius.summary, /API contract/);
});

test("deterministic: same inputs give an identical assessment and hash; any input change alters the hash", () => {
  const a1 = assess(A.id, "v4.12.0");
  const a2 = assess(A.id, "v4.12.0");
  assert.deepEqual(a1, a2);
  assert.match(a1.inputHash, /^[0-9a-f]{64}$/);
  const ctx = engine.buildContext(db, A.id, relId(A.id, "v4.12.0"));
  const h = engine.hashInputs(ctx);
  ctx.pulls[0] = { ...ctx.pulls[0], title: ctx.pulls[0].title + " (edited)" };
  assert.notEqual(engine.hashInputs(ctx), h);
});

test("confidence: first release and truncated history reduce confidence, with reasons", () => {
  const first = assess(A.id, "v4.11.0");
  assert.ok(keys(first).includes("confidence.first_release"));
  const D = repo("truncated");
  release(D.id, "v2.0.0", "2026-09-01T10:00:00Z");
  pr(D.id, 1, "feat: something", "2026-11-20T10:00:00Z"); // oldest imported commit is after the window start
  release(D.id, "v2.1.0", "2026-11-24T10:00:00Z");
  const a = assess(D.id, "v2.1.0");
  assert.ok(keys(a).includes("confidence.coverage"));
  assert.ok(a.confidence.score < assess(A.id, "v4.12.0").confidence.score);
  assert.ok(keys(a).includes("confidence.no_diffs"));
});


// ------------------------------------------------------- Risk Explanation v2
test("narrative v2: all eight sections are generated and grounded in the scores", () => {
  const a = assess(A.id, "v4.12.0");
  const n = a.narrative;
  assert.equal(n.version, "2.0.0");
  assert.match(n.executiveSummary.headline, /contoso\/payments-api v4\.12\.0: High risk \(\d+\/100\), Delay/);
  assert.ok(n.executiveSummary.body.includes(`${a.risk.score}/100`));
  assert.ok(n.technicalSummary.body.length > 80 && n.technicalSummary.facts.length >= 6);
  assert.equal(n.businessImpact.level, a.businessImpact.level);
  assert.equal(n.businessImpact.affectedAreas[0].area, "Payments & financial flows");
  assert.ok(n.businessImpact.controlAreas.some((c) => /PCI DSS/.test(c)));
  // contributors = every positive risk rule except the baseline, ranked, with shares summing to ~100
  const positives = a.explanations.filter((e) => e.dimension === "risk" && e.points > 0 && e.key !== "risk.base");
  assert.equal(n.riskContributors.length, positives.length);
  assert.equal(n.riskContributors[0].rank, 1);
  assert.ok(Math.abs(n.riskContributors.reduce((t, c) => t + c.sharePct, 0) - 100) <= positives.length);
  assert.ok(n.mitigatingFactors.present.some((m) => m.ruleKey === "risk.mitigation.flags"));
  assert.ok(n.mitigatingFactors.gaps.some((g) => /without a reviewed PR/.test(g)));
  assert.equal(n.deploymentStrategy.approach, "Hold"); // Delay ⇒ hold
  assert.ok(n.deploymentStrategy.approvals.some((x) => x.role === "Security") && n.deploymentStrategy.approvals.some((x) => x.role === "Change Advisory Board"));
  assert.ok(n.rollbackRecommendation.steps.some((st) => /down-migration/.test(st)));
  assert.ok(n.rollbackRecommendation.pointOfNoReturn);
  assert.ok(n.auditNarrative.paragraphs.length === 5 && n.auditNarrative.paragraphs[0].startsWith("Scope."));
  assert.match(n.auditNarrative.reproducibility, new RegExp(a.inputHash));
  for (const k of ["cto", "releaseManager", "auditor", "complianceOfficer"] as const) assert.ok(n.audiences[k].length >= 3, k);
});

test("narrative v2: control observations reflect the evidence", () => {
  const ctl = (t: typeof A, tag: string) => Object.fromEntries(assess(t.id, tag).narrative.auditNarrative.controls.map((c) => [c.id, c]));
  const a = ctl(A, "v4.12.0");
  assert.equal(a.peer_review.status, "Exception"); // 2 direct commits
  assert.deepEqual(a.peer_review.evidence.map((e) => e.ref).sort(), ["d100000", "d200000"]);
  assert.equal(a.review_depth.status, "Exception"); // #104 merged in 20 min
  assert.equal(a.documentation.status, "Exception"); // no release notes, #104 undocumented
  assert.equal(a.sod.status, "Not evidenced"); // honest: reviewer data not imported
  assert.equal(a.rollback_plan.status, "Action required");
  assert.equal(a.emergency_change.status, "Action required"); // hotfix commit
  const b = ctl(B, "v1.4.1");
  assert.equal(b.peer_review.status, "Satisfied");
  assert.equal(b.testing.status, "Satisfied");
  assert.equal(b.rollback_plan.status, "Satisfied");
  assert.equal(b.emergency_change, undefined);
});

test("narrative v2: Approve and Block produce matching deployment strategies", () => {
  const b = assess(B.id, "v1.4.1").narrative;
  assert.equal(b.deploymentStrategy.approach, "Standard");
  assert.match(b.executiveSummary.bottomLine, /^Approve for deployment/);
  const c = assess(C.id, "v6.0.0").narrative;
  assert.equal(c.deploymentStrategy.approach, "Hold");
  assert.match(c.deploymentStrategy.window, /Not schedulable/);
  assert.match(c.rollbackRecommendation.pointOfNoReturn ?? "", /snapshot/);
});

test("narrative v2: deterministic, and the Markdown export contains every section", async () => {
  assert.deepEqual(assess(A.id, "v4.12.0").narrative, assess(A.id, "v4.12.0").narrative);
  const a = assess(A.id, "v4.12.0");
  const md = engine.renderMarkdown(a.narrative, { repository: "contoso/payments-api", tag: "v4.12.0", engineVersion: a.engineVersion, inputHash: a.inputHash });
  for (const h of ["Executive summary", "Technical summary", "Business impact", "Risk contributors", "Mitigating factors", "Deployment strategy", "Rollback recommendation", "Audit narrative", "Audience briefs"]) assert.ok(md.includes(`## ${h}`), h);
  if (process.env.WRITE_SAMPLE) (await import("node:fs")).writeFileSync(process.env.WRITE_SAMPLE, md);
});

test("persistence: assessRepository stores assessments + explanations and skips unchanged inputs", () => {
  const r1 = engine.assessRepository(db, A.id);
  assert.equal(r1.assessed, 2);
  const r2 = engine.assessRepository(db, A.id);
  assert.deepEqual([r2.assessed, r2.unchanged], [0, 2]);

  const list = engine.listAssessments(db, A.id);
  assert.deepEqual(list.map((x) => x.tag_name), ["v4.12.0", "v4.11.0"]);
  const full = engine.getAssessment(db, A.id, relId(A.id, "v4.12.0"))!;
  const direct = assess(A.id, "v4.12.0");
  assert.equal(full.risk.score, direct.risk.score);
  assert.equal(full.risk.explanations.length, direct.explanations.filter((e) => e.dimension === "risk").length);
  assert.deepEqual(full.recommendation.conditions, direct.recommendation.conditions);
  assert.deepEqual(full.attributed.pulls, [101, 102, 103, 104, 105]);
  assert.deepEqual(full.narrative, direct.narrative); // narrative persisted
  const md = engine.getAssessmentMarkdown(db, A.id, relId(A.id, "v4.12.0"))!;
  assert.ok(md.startsWith("# Release risk assessment: contoso/payments-api v4.12.0"));
  assert.equal(q.listReleases(db, A.id, 1)[0].risk_score, direct.risk.score); // exposed on the releases endpoint

  // New data in the window → only that release is re-assessed
  pr(A.id, 108, "fix(refunds): idempotency keys", "2026-11-27T12:00:00Z");
  const r3 = engine.assessRepository(db, A.id);
  assert.deepEqual([r3.assessed, r3.unchanged], [1, 1]);

  // Cascade: deleting the repository removes assessments and explanations
  const aid = (db.prepare("SELECT id FROM release_assessments WHERE release_id = ?").get(relId(A.id, "v4.12.0")) as { id: number }).id;
  q.deleteRepository(db, user.id, A.id);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM assessment_explanations WHERE assessment_id = ?").get(aid) as { n: number }).n, 0);
});
