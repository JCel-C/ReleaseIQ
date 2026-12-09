// Test results and coverage from CI: parsers (JUnit, Cobertura, JaCoCo, LCOV, Istanbul), upload tokens, the
// upload endpoint, matching reports to a change's commits, the engine rules (failing tests delay a change,
// passing tests and coverage lower risk), re-scoring after an upload, the tests-passed policy, the Tests
// card data, and the privacy scope. Simulated GitHub, in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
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
const parse = await import("../lib/testresults/parse");
const store = await import("../lib/testresults/store");
const { assessRelease, buildContext } = await import("../lib/engine");
const { evaluatePolicies, defaultSettings } = await import("../lib/governance/policies");
const gov = await import("../lib/governance/store");
const { listAudit } = await import("../lib/governance/audit");
const { SCOPED_TABLES } = await import("../lib/privacy/scope");
const { liveDetail } = await import("../lib/live/views");
const { analysisFor } = await import("../lib/live/analysis");
const { demoInsights } = await import("../lib/demoInsights");
const { releases: demoReleases } = await import("../lib/data");
const { POST: upload } = await import("../app/api/ci/test-results/route");

// ------------------------------------------------------------------ fake GitHub
const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pull = (num: number, title: string, o: Partial<{ state: string; merged_at: string | null; labels: string[] }> = {}) => ({
  id: 5000 + num, number: num, title, body: "Implements the change with tests. Rollout behind a feature flag.", state: o.state ?? "open", draft: false, user: { login: "maya" },
  head: { ref: `feat/${num}`, sha: num === 7 ? "b2".padStart(40, "0") : `head${num}` }, base: { ref: "main" }, merge_commit_sha: null, labels: (o.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/contoso/payments/pull/${num}`,
  created_at: iso("2026-11-26T09:00:00"), updated_at: iso("2026-11-26T10:00:00"), closed_at: null, merged_at: o.merged_at ?? null,
});
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Adds settlement retries and payment reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  commits: [commit("a1", "feat(payments): settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [pull(3, "feat(payments): settlement retries", { state: "closed", merged_at: iso("2026-11-18T10:00:00") }), pull(7, "feat(auth): rotate session signing keys and migrate the sessions table", { labels: ["security"] })],
  prCommits: new Map([[7, [commit("b1", "feat(auth): rotate session signing keys", iso("2026-11-26T09:30:00")), commit("b2", "feat(db): migration to add key_version column", iso("2026-11-26T09:40:00"))]]]),
};
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const page = url.searchParams.get("page");
  let m;
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)\/commits$/))) return ok(page ? [] : gh.prCommits.get(Number(m[1])) ?? []);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)$/))) return ok(gh.pulls.find((p) => p.number === Number(m![1])));
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: `Not Found: ${method} ${path}` }, 404);
}) as typeof fetch;

const db = getDb();
const user = q.upsertUser(db, { id: 41, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 42, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, {
  id: 4244, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: "Card and bank payments", private: true,
  default_branch: "main", language: "TypeScript", html_url: "https://github.com/contoso/payments", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
});
const theirs = q.connectRepository(db, other.id, {
  id: 4245, name: "ledger", full_name: "eve/ledger", owner: { login: "eve" }, description: null, private: true,
  default_branch: "main", language: "Go", html_url: "https://github.com/eve/ledger", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
});
const HEAD = "b2".padStart(40, "0"); // PR #7's head commit
const A1 = "a1".padStart(40, "0"); // in release v1.1.0
const now = new Date("2026-12-09T10:00:00Z");

const junit = (cases: { name: string; fail?: string; skip?: boolean }[], suite = "payments") =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites><testsuite name="${suite}" tests="${cases.length}">${cases.map((c) => `<testcase classname="${suite}.Spec" name="${c.name}" time="0.25">${c.fail ? `<failure message="${c.fail}" type="AssertionError"><![CDATA[at <anonymous>]]></failure>` : ""}${c.skip ? "<skipped/>" : ""}</testcase>`).join("")}</testsuite></testsuites>`;
const passing = junit([{ name: "settles a payment" }, { name: "refunds a payment" }, { name: "rejects an expired card" }]);
const failing = junit([{ name: "settles a payment" }, { name: "rotates the signing key", fail: "expected key_version 2, got 1" }, { name: "keeps old sessions valid", fail: "401 &amp; logged out" }]);
const cobertura = (rate: number) => `<?xml version="1.0" ?><coverage line-rate="${rate}" branch-rate="0.5" lines-covered="${Math.round(rate * 1000)}" lines-valid="1000" branches-covered="50" branches-valid="100" version="7.4"><sources/><packages/></coverage>`;

let token = "";
const auth = () => store.authenticateUpload(db, `Bearer ${token}`)!;

test("setup: the fake repository imports and scores", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  const pr = db.prepare("SELECT head_sha FROM pr_assessments WHERE repository_id = ? AND number = 7").get(repo.id) as { head_sha: string };
  assert.equal(pr.head_sha, HEAD);
});

// ------------------------------------------------------------------ parsers
test("JUnit: cases, failures and errors, skipped, entities and CDATA, nested suites, attribute-only reports", () => {
  const r = parse.parseJUnit(failing);
  assert.deepEqual([r.tests, r.failed, r.skipped], [3, 2, 0]);
  assert.equal(r.durationMs, 750);
  assert.deepEqual(r.failing[1], { name: "keeps old sessions valid", classname: "payments.Spec", message: "401 & logged out" });
  const nested = parse.parseJUnit(`<testsuites><testsuite name="all" tests="3"><testsuite name="a"><testcase name="x"><error message="boom"/></testcase><testcase name="y"/></testsuite><testsuite name="b"><testcase name="z"><skipped message="flaky"/></testcase></testsuite></testsuite></testsuites>`);
  assert.deepEqual([nested.tests, nested.failed, nested.skipped], [3, 1, 1]);
  assert.equal(nested.failing[0].message, "boom");
  const attrs = parse.parseJUnit(`<testsuites><testsuite name="go" tests="12" failures="1" errors="1" skipped="2" time="1.5"/><testsuite name="go2" tests="3" time="0.5"/></testsuites>`);
  assert.deepEqual([attrs.tests, attrs.failed, attrs.skipped, attrs.durationMs], [15, 2, 2, 2000]);
  const many = parse.parseJUnit(junit(Array.from({ length: 30 }, (_, i) => ({ name: `t${i}`, fail: "x" }))));
  assert.equal(many.failed, 30);
  assert.equal(many.failing.length, parse.MAX_FAILING, "only the first failures are kept");
  assert.throws(() => parse.parseJUnit("<html><body>nope</body></html>"), parse.ReportError);
});

test("parser hardening: linear on hostile input, no prototype pollution, bad character references", () => {
  const t0 = Date.now();
  for (const evil of ["<!--".repeat(200_000), "<![CDATA[".repeat(100_000), "<testsuite " + "a".repeat(500_000), "<testsuite " + " ".repeat(500_000) + "x", `<testcase name="${"<".repeat(300_000)}`]) {
    assert.throws(() => parse.parseJUnit(evil), parse.ReportError);
  }
  assert.ok(Date.now() - t0 < 2000, `hostile inputs parse in linear time (${Date.now() - t0} ms)`);
  const polluted = parse.parseJUnit(`<testsuite __proto__="x" constructor="y" tests="1"><testcase name="a" __proto__="z"/></testsuite>`);
  assert.equal(polluted.tests, 1);
  assert.equal(({} as Record<string, unknown>).x, undefined, "Object.prototype untouched");
  const odd = parse.parseJUnit(`<testsuite><!-- a > b --><testcase name="x > y" classname='C'><failure message="&#99999999; &#x41; &lt;ok&gt;"/></testcase></testsuite>`);
  assert.deepEqual(odd.failing[0], { name: "x > y", classname: "C", message: "\uFFFD A <ok>" });
});

test("coverage: Cobertura (counts or rates), JaCoCo report totals, LCOV sums, Istanbul summary; detection", () => {
  assert.deepEqual(parse.parseCobertura(cobertura(0.83)).lines, { covered: 830, total: 1000 });
  assert.deepEqual(parse.parseCobertura(`<coverage line-rate="0.715" branch-rate="0" branches-valid="0"></coverage>`), { lines: { covered: 715, total: 1000 }, branches: null });
  const jacoco = parse.parseJaCoCo(`<report name="r"><package name="p"><counter type="LINE" missed="1" covered="1"/></package><counter type="LINE" missed="25" covered="75"/><counter type="BRANCH" missed="5" covered="5"/></report>`);
  assert.deepEqual(jacoco, { lines: { covered: 75, total: 100 }, branches: { covered: 5, total: 10 } });
  assert.deepEqual(parse.parseLcov("TN:\nSF:a\nLF:10\nLH:5\nend_of_record\nSF:b\nLF:30\nLH:30\nBRF:2\nBRH:1\nend_of_record\n"), { lines: { covered: 35, total: 40 }, branches: { covered: 1, total: 2 } });
  assert.deepEqual(parse.parseIstanbul(`{"total":{"lines":{"total":50,"covered":40,"pct":80}}}`), { lines: { covered: 40, total: 50 }, branches: null });
  assert.equal(parse.detectFormat(failing), "junit");
  assert.equal(parse.detectFormat(cobertura(0.5)), "cobertura");
  assert.equal(parse.detectFormat(`<?xml version="1.0"?><!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd"><report name="x"><sessioninfo id="a"/></report>`), "jacoco");
  assert.equal(parse.detectFormat("TN:\nSF:a\nLF:1\nLH:1\nend_of_record\n"), "lcov");
  assert.equal(parse.detectFormat(`{"total":{"lines":{"pct":1}}}`), "istanbul");
  assert.equal(parse.detectFormat("hello"), null);
  assert.throws(() => parse.parseReport("hello"), /Couldn't recognise/);
  assert.equal(parse.pctOf({ covered: 2, total: 3 }), 66.7);
});

// ------------------------------------------------------------------ tokens
test("upload tokens: created once, only a hash stored, authenticate, revoke; admins' actions audited", () => {
  assert.throws(() => store.createUploadToken(db, user.id, "sofia", "  "), /name/);
  const t = store.createUploadToken(db, user.id, "sofia", "payments CI", now);
  token = t.token;
  assert.match(token, /^riq_up_[A-Za-z0-9_-]{43}$/);
  assert.equal(t.row.hint, token.slice(-4));
  const raw = db.prepare("SELECT * FROM upload_tokens WHERE id = ?").get(t.row.id) as Record<string, unknown>;
  assert.ok(!JSON.stringify(raw).includes(token), "the token itself is never stored");
  assert.equal(auth().userId, user.id);
  assert.equal(store.authenticateUpload(db, "Bearer riq_up_wrong"), null);
  assert.equal(store.authenticateUpload(db, null), null);
  const spare = store.createUploadToken(db, user.id, "sofia", "spare", now);
  assert.equal(store.listUploadTokens(db, user.id).length, 2);
  assert.equal(store.revokeUploadToken(db, other.id, "eve", spare.row.id), false, "another workspace can't revoke it");
  assert.equal(store.revokeUploadToken(db, user.id, "sofia", spare.row.id), true);
  assert.equal(store.authenticateUpload(db, `Bearer ${spare.token}`), null, "revoked tokens stop working");
  assert.deepEqual(store.listUploadTokens(db, user.id).map((x) => x.name), ["payments CI"]);
  const actions = listAudit(db, { userId: user.id }).map((e) => e.action);
  assert.ok(actions.includes("tests.token.created") && actions.includes("tests.token.revoked"));
});

// ------------------------------------------------------------------ ingest
test("ingest: validated, scoped to the workspace's repositories, replaced per suite and commit", () => {
  const up = (o: Partial<Parameters<typeof store.ingestReport>[2]>) => store.ingestReport(db, auth(), { repository: "contoso/payments", sha: HEAD, suite: "unit", body: passing, ...o }, now);
  const bad = (o: Partial<Parameters<typeof store.ingestReport>[2]>, re: RegExp, status: number) => assert.throws(() => up(o), (e: Error & { status?: number }) => re.test(e.message) && e.status === status);
  bad({ repository: "eve/ledger" }, /isn't connected/, 404);
  bad({ sha: "abc123" }, /full commit SHA/, 400);
  bad({ suite: "unit<script>" }, /suite may contain/, 400);
  bad({ format: "xunit" }, /format must be/, 400);
  bad({ body: "  " }, /empty/, 400);
  bad({ body: "<html/>" }, /Couldn't recognise/, 422);
  bad({ body: "<testsuites></testsuites>" }, /No <testsuite>/, 422);
  bad({ body: `<testsuite name="x" tests="0"></testsuite>` }, /no tests/, 422);
  bad({ body: "<html/>", format: "junit" }, /No <testsuite>/, 422);
  const first = up({ body: failing, runUrl: "https://github.com/contoso/payments/actions/runs/1", repository: "Contoso/Payments", sha: HEAD.toUpperCase() });
  assert.deepEqual([first.kind, first.format, first.tests, first.failed, first.suite, first.sha], ["tests", "junit", 3, 2, "unit", HEAD]);
  assert.deepEqual(first.prNumbers, [7], "the open PR on this commit is re-scored");
  const again = up({ body: failing });
  assert.equal(again.id, first.id, "same suite and commit: replaced, not duplicated");
  const cov = up({ body: cobertura(0.35) });
  assert.deepEqual([cov.kind, cov.lineCoverage, cov.branchCoverage], ["coverage", 35, 50]);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM test_reports").get() as { n: number }).n, 2);
  assert.ok(store.listUploadTokens(db, user.id)[0].last_used_at, "token use is recorded");
  assert.ok(listAudit(db, { userId: user.id }).some((e) => e.action === "tests.uploaded" && e.actor === "ci:payments CI"));
});

test("suites: newest commit with results wins per suite; tests and coverage combined", () => {
  const s = store.suitesFor(db, repo.id, [A1, HEAD]);
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].suite, s[0].sha, s[0].tests, s[0].failed, s[0].lineCoverage], ["unit", HEAD, 3, 2, 35]);
  assert.deepEqual(s[0].formats.sort(), ["cobertura", "junit"]);
  assert.equal(s[0].runUrl, null, "the latest upload had no run URL");
  assert.deepEqual(store.suitesFor(db, repo.id, ["f".repeat(40)]), []);
  assert.equal(store.testEvidenceFor(db, repo.id, []), undefined);
  assert.deepEqual(store.suitesFor(db, theirs.id, [HEAD]), [], "per repository");
});

// ------------------------------------------------------------------ engine
test("engine: failing tests add risk, delay the change and become a condition; coverage and passing tests count; hashed", () => {
  const releaseId = (db.prepare("SELECT id FROM releases WHERE repository_id = ? AND tag_name = 'v1.1.0'").get(repo.id) as { id: number }).id;
  const ctx = buildContext(db, repo.id, releaseId);
  assert.equal(ctx.tests, undefined, "nothing uploaded for the release's commits yet");
  const base = assessRelease(ctx);
  assert.equal(base.signals.testResults, null);
  assert.equal(base.narrative.auditNarrative.controls.find((c) => c.id === "testing")!.detail.includes("no test results uploaded from CI"), true);
  const suite = (o: Partial<NonNullable<typeof ctx.tests>["suites"][number]>) => ({ suite: "unit", sha: A1, tests: 200, failed: 0, skipped: 0, lineCoverage: 85, branchCoverage: 70, failing: [], ...o });

  const red = assessRelease({ ...ctx, tests: { suites: [suite({ failed: 3, failing: [{ name: "settles", classname: "Pay" }, { name: "refunds", classname: null }] })] } });
  const f = red.explanations.find((e) => e.key === "risk.tests.failing")!;
  assert.equal(f.points, 16);
  assert.deepEqual(f.evidence[0], { kind: "test", ref: "unit", title: "Pay › settles" });
  assert.equal(red.recommendation.decision, "Delay");
  assert.ok(red.explanations.some((e) => e.key === "rec.delay.tests"));
  assert.match(red.recommendation.conditions[0], /Fix the 3 failing tests/);
  assert.equal(red.narrative.auditNarrative.controls.find((c) => c.id === "testing")!.status, "Action required");
  assert.deepEqual(red.signals.testResults, { suites: 1, tests: 200, failed: 3, skipped: 0, lineCoverage: 85 });
  assert.ok(red.risk.score > base.risk.score);

  const green = assessRelease({ ...ctx, tests: { suites: [suite({})] } });
  assert.equal(green.explanations.find((e) => e.key === "risk.mitigation.test_results")!.points, -6, "passing with ≥ 80% coverage");
  assert.equal(green.narrative.auditNarrative.controls.find((c) => c.id === "testing")!.status, "Satisfied");
  assert.ok(green.risk.score <= base.risk.score);
  assert.equal(assessRelease({ ...ctx, tests: { suites: [suite({ lineCoverage: null })] } }).explanations.find((e) => e.key === "risk.mitigation.test_results")!.points, -4);

  const thin = assessRelease({ ...ctx, tests: { suites: [suite({ lineCoverage: 30, tests: 10, skipped: 4 })] } });
  assert.equal(thin.explanations.find((e) => e.key === "risk.tests.coverage")!.points, 6);
  assert.ok(thin.explanations.some((e) => e.key === "confidence.skipped_tests"));
  assert.equal(assessRelease({ ...ctx, tests: { suites: [suite({ lineCoverage: 55 })] } }).explanations.find((e) => e.key === "risk.tests.coverage")!.points, 3);

  assert.notEqual(green.inputHash, base.inputHash, "test results are part of the inputs");
  assert.equal(assessRelease({ ...ctx, tests: { suites: [suite({})] } }).inputHash, green.inputHash, "deterministic");
  assert.notEqual(red.inputHash, green.inputHash);
});

// ------------------------------------------------------------------ re-scoring
test("upload → re-score: the PR on that commit picks up the failing tests, then the fix", async () => {
  await live.syncRepository(repo.id, { reason: "tests", prNumbers: [7] }, db);
  const d = liveDetail(db, user.id, `pr-${repo.id}-7`, () => null)!;
  assert.ok(d.assessment.explanations.some((e) => e.key === "risk.tests.failing"));
  assert.ok(d.assessment.explanations.some((e) => e.key === "risk.tests.coverage"), "35% coverage");
  assert.equal(d.assessment.recommendation.decision, "Delay");
  assert.deepEqual(d.assessment.signals.testResults, { suites: 1, tests: 3, failed: 2, skipped: 0, lineCoverage: 35 });
  const redHash = d.assessment.inputHash;

  store.ingestReport(db, auth(), { repository: "contoso/payments", sha: HEAD, suite: "unit", body: passing }, now);
  store.ingestReport(db, auth(), { repository: "contoso/payments", sha: HEAD, suite: "unit", body: cobertura(0.9) }, now);
  await live.syncRepository(repo.id, { reason: "tests", prNumbers: [7] }, db);
  const g = liveDetail(db, user.id, `pr-${repo.id}-7`, () => null)!;
  assert.notEqual(g.assessment.inputHash, redHash, "a new assessment, so earlier approvals no longer apply");
  assert.ok(!g.assessment.explanations.some((e) => e.key === "risk.tests.failing"));
  assert.ok(g.assessment.explanations.some((e) => e.key === "risk.mitigation.test_results"));
  assert.notEqual(g.assessment.recommendation.decision, "Delay");
});

test("upload → re-score: a release picks up results for its commits; the Tests card shows what was scored", async () => {
  store.ingestReport(db, auth(), { repository: "contoso/payments", sha: A1, suite: "integration", body: junit([{ name: "end to end", fail: "timeout" }], "it") }, now);
  await live.syncRepository(repo.id, { reason: "tests" }, db);
  const a = analysisFor(db, user.id, "live-2").sel!;
  assert.equal(a.slug, "live-2");
  assert.ok(a.d.assessment.explanations.some((e) => e.key === "risk.tests.failing"));
  assert.equal(a.insights.tests.suites.length, 1);
  assert.deepEqual([a.insights.tests.suites[0].suite, a.insights.tests.suites[0].failed, a.insights.tests.suites[0].failing[0].message], ["integration", 1, "timeout"]);
  assert.deepEqual(a.insights.tests.totals, a.d.assessment.signals.testResults, "the card matches the score");
  const pr = analysisFor(db, user.id, `pr-${repo.id}-7`).sel!;
  assert.deepEqual(pr.insights.tests.totals, { suites: 1, tests: 3, failed: 0, skipped: 0, lineCoverage: 90 });
  const v1 = analysisFor(db, user.id, "live-1").sel!;
  assert.equal(v1.insights.tests.suites.length, 0, "the earlier release has no results");
});

// ------------------------------------------------------------------ policy
test("tests-passed policy: off by default; fails on failures, missing results or low coverage", () => {
  const a = liveDetail(db, user.id, `pr-${repo.id}-7`, () => null)!.assessment;
  const settings = (params: Record<string, number>) => defaultSettings().map((s) => (s.key === "tests-passed" ? { ...s, mode: "block" as const, params } : s));
  const res = (assessment: typeof a, params: Record<string, number>) => evaluatePolicies({ assessment, kind: "pr" }, settings(params)).results.find((r) => r.key === "tests-passed")!;
  assert.equal(evaluatePolicies({ assessment: a, kind: "pr" }).results.find((r) => r.key === "tests-passed")!.outcome, "off");
  assert.equal(res(a, { minCoverage: 0, requireResults: 1 }).outcome, "pass");
  assert.match(res(a, { minCoverage: 0, requireResults: 1 }).detail, /All 3 tests passed, line coverage 90%/);
  assert.equal(res(a, { minCoverage: 95, requireResults: 1 }).outcome, "blocked");
  const red = { ...a, signals: { ...a.signals, testResults: { suites: 1, tests: 3, failed: 1, skipped: 0, lineCoverage: 90 } } };
  assert.match(res(red, { minCoverage: 0, requireResults: 1 }).detail, /1 of 3 tests failed/);
  const none = { ...a, signals: { ...a.signals, testResults: null } };
  assert.equal(res(none, { minCoverage: 0, requireResults: 1 }).outcome, "blocked");
  assert.equal(res(none, { minCoverage: 0, requireResults: 0 }).outcome, "na");
  const old = { ...a, signals: { ...a.signals, testResults: undefined } };
  assert.equal(res(old, { minCoverage: 0, requireResults: 1 }).outcome, "na", "assessments from before engine 1.4.0");
  gov.savePolicySetting(db, user.id, "sofia", "tests-passed", "block", { minCoverage: 80, requireResults: 1 });
  const g = gov.governanceFor(db, user.id, { type: "pr", repositoryId: repo.id, ref: 7, author: "maya", assessment: a });
  assert.equal(g.gate.results.find((r) => r.key === "tests-passed")!.outcome, "pass");
});

// ------------------------------------------------------------------ endpoint
test("POST /api/ci/test-results: token required, 201 with the parsed numbers, errors as JSON", async () => {
  const url = `https://riq-demo.trycloudflare.com/api/ci/test-results?repository=contoso/payments&sha=${HEAD}&suite=e2e`;
  const req = (headers: Record<string, string>, body: string, u = url) => new Request(u, { method: "POST", headers: { "x-forwarded-for": "198.51.100.7", ...headers }, body });
  assert.equal((await upload(req({}, passing))).status, 401);
  assert.equal((await upload(req({ authorization: "Bearer riq_up_nope" }, passing))).status, 401);
  const ok = await upload(req({ authorization: `Bearer ${token}` }, passing));
  assert.equal(ok.status, 201);
  const b = (await ok.json()) as { report: { suite: string; tests: number; prNumbers: number[] } };
  assert.deepEqual([b.report.suite, b.report.tests, b.report.prNumbers], ["e2e", 3, [7]]);
  const bad = await upload(req({ authorization: `Bearer ${token}` }, "nope"));
  assert.equal(bad.status, 422);
  assert.match(((await bad.json()) as { error: string }).error, /Couldn't recognise/);
  const big = await upload(req({ authorization: `Bearer ${token}`, "content-length": String(11 * 1024 * 1024) }, "x"));
  assert.equal(big.status, 413);
  await new Promise((r) => setTimeout(r, 50)); // let the background re-score finish
});

// ------------------------------------------------------------------ misc
test("recent uploads, demo results, privacy scope", () => {
  const recent = store.recentUploads(db, user.id);
  assert.ok(recent.some((r) => r.suite === "e2e" && r.kind === "tests"));
  assert.match(recent.find((r) => r.kind === "coverage")!.summary, /line coverage 90%/);
  assert.deepEqual(store.recentUploads(db, other.id), []);
  const red = demoReleases.find((r) => r.signals.failingTests > 0)!;
  const t = demoInsights(red).tests;
  assert.equal(t.totals!.failed, red.signals.failingTests);
  assert.ok(t.suites[0].failing.length > 0);
  const scope = new Map(SCOPED_TABLES.map((s) => [s.table, s]));
  assert.ok(scope.has("test_reports"));
  assert.deepEqual(scope.get("upload_tokens")!.omit, ["token_hash"]);
});
