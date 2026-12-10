// Delivery methodologies (conformance + presets) and the cost of downtime for a blast radius.
// Pure functions first, then workspace settings on an in-memory DB with a simulated GitHub. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const m = await import("../lib/methodology");
const dt = await import("../lib/downtime");
type SignalSnapshot = import("../lib/engine/types").SignalSnapshot;

const sig = (o: Partial<SignalSnapshot> = {}): SignalSnapshot => ({
  pullCount: 4, commitCount: 8, authorCount: 2, firstTimeAuthors: 0, daysSincePrevious: 6, semverBump: "minor", categories: {}, breakingChanges: 0, reverts: 0, hotfixes: 0,
  unlinkedCommitRatio: 0, fastMergedPulls: 0, undocumentedPullRatio: 0, flaggedChanges: 0, testChanges: 4, scopes: [], publishedWeekday: 2, publishedHourUtc: 10, windowCovered: true, ...o,
});

// ------------------------------------------------------------------ methodologies (pure)
test("eight methodologies, each with practices and a preset that only uses real policies", async () => {
  const { POLICY_BY_KEY } = await import("../lib/governance/policies");
  assert.deepEqual(m.METHODOLOGIES.map((x) => x.id), ["scrum", "kanban", "tdd", "bdd", "devops", "trunk", "waterfall", "safe"]);
  for (const x of m.METHODOLOGIES) {
    assert.ok(x.practices.length >= 3, x.id);
    for (const p of x.preset) {
      const def = POLICY_BY_KEY.get(p.key);
      assert.ok(def, `${x.id} preset uses unknown policy ${p.key}`);
      for (const k of Object.keys(p.params ?? {})) assert.ok(def!.params.some((d) => d.key === k), `${x.id}: ${p.key} has no param ${k}`);
    }
  }
});

test("names people actually type map to a methodology", () => {
  assert.equal(m.normalizeMethodology("Scrum"), "scrum");
  assert.equal(m.normalizeMethodology("agile"), "scrum");
  assert.equal(m.normalizeMethodology("Test-Driven Development"), "tdd");
  assert.equal(m.normalizeMethodology("continuous delivery"), "devops");
  assert.equal(m.normalizeMethodology("V-Model"), "waterfall");
  assert.equal(m.normalizeMethodology("trunk based"), "trunk");
  assert.equal(m.normalizeMethodology("SAFe"), "safe");
  assert.equal(m.normalizeMethodology("cowboy coding"), null);
  assert.equal(m.normalizeMethodology(42), null);
});

test("a disciplined Scrum release conforms; a big, late, unreviewed one is off track", () => {
  const good = m.evaluateConformance("scrum", { kind: "release", signals: sig() })!;
  assert.equal(good.score, 100);
  assert.equal(good.level, "Conforms");
  const bad = m.evaluateConformance("scrum", { kind: "release", signals: sig({ pullCount: 40, daysSincePrevious: 45, unlinkedCommitRatio: 0.5, undocumentedPullRatio: 0.9, testChanges: 0, reverts: 2 }) })!;
  assert.equal(bad.score, 0);
  assert.equal(bad.level, "Off track");
  assert.match(bad.summary, /Missed: /);
});

test("TDD wants tests with every change; partial credit when only some have them", () => {
  const all = m.evaluateConformance("tdd", { kind: "release", signals: sig({ pullCount: 4, testChanges: 4 }) })!;
  const some = m.evaluateConformance("tdd", { kind: "release", signals: sig({ pullCount: 4, testChanges: 1 }) })!;
  const none = m.evaluateConformance("tdd", { kind: "release", signals: sig({ pullCount: 4, testChanges: 0 }) })!;
  const status = (c: typeof all) => c.results.find((r) => r.id === "tests-every-change")!.status;
  assert.equal(status(all), "met");
  assert.equal(status(some), "partial");
  assert.equal(status(none), "missed");
  assert.ok(all.score! > some.score! && some.score! > none.score!);
});

test("Waterfall checks sign-off, the change window and semver; release-only checks skip PRs", () => {
  const friday = m.evaluateConformance("waterfall", { kind: "release", signals: sig({ publishedWeekday: 5, publishedHourUtc: 19, breakingChanges: 1, semverBump: "minor" }), approvalsComplete: false })!;
  const byId = Object.fromEntries(friday.results.map((r) => [r.id, r.status]));
  assert.equal(byId["approvals"], "missed");
  assert.equal(byId["change-window"], "partial");
  assert.equal(byId["semver"], "missed");
  const weekend = m.evaluateConformance("waterfall", { kind: "release", signals: sig({ publishedWeekday: 6 }) })!;
  assert.equal(weekend.results.find((r) => r.id === "change-window")!.status, "missed");
  const pr = m.evaluateConformance("waterfall", { kind: "pr", signals: sig({ pullCount: 1 }), approvalsComplete: null })!;
  assert.ok(pr.results.filter((r) => ["approvals", "change-window", "semver"].includes(r.id)).every((r) => r.status === "na"));
});

test("not-applicable practices don't count; nothing applicable means not enough data", () => {
  const first = m.evaluateConformance("kanban", { kind: "release", signals: sig({ daysSincePrevious: null }) })!;
  assert.equal(first.results.find((r) => r.id === "cadence")!.status, "na");
  assert.equal(first.score, 100, "the first release isn't penalised for having no previous release");
  const empty = m.evaluateConformance("bdd", { kind: "release", signals: sig({ pullCount: 0, commitCount: 0, testChanges: 0 }) })!;
  assert.equal(empty.score, null);
  assert.equal(empty.level, "Not enough data");
  assert.equal(m.evaluateConformance("nope", { kind: "release", signals: sig() }), null);
});

test("conformance is deterministic", () => {
  const c = { kind: "release" as const, signals: sig({ pullCount: 9, testChanges: 3 }) };
  assert.deepEqual(m.evaluateConformance("devops", c), m.evaluateConformance("devops", c));
});

// ------------------------------------------------------------------ downtime (pure)
const impact = {
  service: "payments-api",
  impacted: [
    { id: "checkout-web", label: "checkout-web", kind: "service" as const, connected: true, depth: 1, likelihood: 0.8, level: "High" as const, path: [], via: "api" as const, criticality: "high" as const, explanation: "" },
    { id: "data-pipeline", label: "data-pipeline", kind: "service" as const, connected: true, depth: 2, likelihood: 0.25, level: "Low" as const, path: [], via: "data" as const, criticality: "low" as const, explanation: "" },
    { id: "stripe", label: "Stripe", kind: "external" as const, connected: false, depth: 1, likelihood: 0.5, level: "Medium" as const, path: [], via: "api" as const, explanation: "" },
  ],
};

test("downtime: expected, if-it-fails and worst case follow the documented formula", () => {
  const e = dt.estimateDowntime({ impact, serviceNode: { label: "payments-api", criticality: "high" }, riskLevel: "High", rollback: "High", currency: "USD", defaults: { high: 10_000, medium: 2_500, low: 500 }, costs: { "payments-api": 40_000 } });
  // outage: detect 0.25h + rollback 1h = 1.25h; worst: 0.5h + 2h = 2.5h
  assert.deepEqual(e.outageHours, { expected: 1.25, worst: 2.5 });
  assert.equal(e.chanceOfFailure, dt.FAILURE_RATE.High);
  assert.equal(e.chanceSource, "risk level");
  // weighted per hour = 40,000 + 0.8×10,000 + 0.25×500 = 48,125 → if it fails = 1.25 × 48,125
  assert.equal(e.ifFails, Math.round(1.25 * 48_125));
  assert.equal(e.expected, Math.round(0.18 * Math.round(1.25 * 48_125)));
  // worst case = 2.5 × (40,000 + 10,000 + 500)
  assert.equal(e.worstCase, Math.round(2.5 * 50_500));
  assert.deepEqual(e.lines.map((l) => l.service), ["payments-api", "checkout-web", "data-pipeline"], "external services are excluded");
  assert.equal(e.lines[0].costSource, "set");
  assert.equal(e.missingCosts, 2);
  assert.ok(e.assumptions.some((a) => /default cost/.test(a)));
});

test("downtime: similar past releases replace the default chance once there are enough outcomes", () => {
  const base = { impact, riskLevel: "Medium" as const, rollback: "Low" as const, currency: "ZAR" as const, defaults: dt.DEFAULT_COSTS, costs: {} };
  assert.equal(dt.estimateDowntime({ ...base, history: { withOutcome: 2, badRate: 0.5 } }).chanceSource, "risk level");
  const h = dt.estimateDowntime({ ...base, history: { withOutcome: 5, badRate: 0.3 } });
  assert.equal(h.chanceSource, "similar releases");
  assert.equal(h.chanceOfFailure, 0.3);
  assert.equal(h.currency, "ZAR");
});

test("money and hours read naturally", () => {
  assert.equal(dt.fmtMoney(1234, "USD"), "$1,234");
  assert.equal(dt.fmtMoney(1_250_000, "USD", true), "$1.3M");
  assert.equal(dt.fmtMoney(150_000, "ZAR", true), "R150K", "no trailing .0 (was a hydration mismatch)");
  assert.equal(dt.fmtMoney(8750, "ZAR"), "R8,750");
  assert.equal(dt.fmtMoney(2500, "EUR", true), "€2,500");
  assert.equal(dt.fmtMoney(1_000_000, "GBP", true), "£1M");
  assert.equal(dt.fmtHours(0.5), "30 min");
  assert.equal(dt.fmtHours(1.25), "1 h 15 min");
  assert.equal(dt.fmtHours(2), "2 h");
});

// ------------------------------------------------------------------ workspace settings (DB)
const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const ws = await import("../lib/workspace");
const gov = await import("../lib/governance/store");
const { listAudit } = await import("../lib/governance/audit");
const { liveInsights } = await import("../lib/live/insights");
const { demoInsights } = await import("../lib/demoInsights");
const { liveDetail } = await import("../lib/live/views");
const { loadAssessmentDocument } = await import("../lib/engine");
const { releases: demoReleases } = await import("../lib/data");

const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Adds settlement retries and payment reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  commits: [commit("a1", "feat(payments): settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [{ id: 5003, number: 3, title: "feat(payments): settlement retries", body: "Adds retries with tests.", state: "closed", draft: false, user: { login: "maya" }, head: { ref: "f", sha: "h" }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-17T09:00:00"), updated_at: iso("2026-11-18T10:00:00"), closed_at: iso("2026-11-18T10:00:00"), merged_at: iso("2026-11-18T10:00:00") }],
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
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const db = getDb();
const user = q.upsertUser(db, { id: 41, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 42, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, { id: 4242, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

test("setup: import and score", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
});

test("settings: defaults, validation and audit", () => {
  assert.deepEqual(ws.getSettings(db, user.id), { currency: "USD", defaultMethodology: null, costByCriticality: dt.DEFAULT_COSTS, aiEnabled: false });
  assert.throws(() => ws.saveSettings(db, user.id, "sofia", { aiEnabled: "yes" }), /true or false/);
  assert.throws(() => ws.saveSettings(db, user.id, "sofia", { currency: "BTC" }), /Currency/);
  assert.throws(() => ws.saveSettings(db, user.id, "sofia", { costByCriticality: { high: -5 } }), /between 0/);
  assert.throws(() => ws.saveSettings(db, user.id, "sofia", { defaultMethodology: "cowboy" }), /Unknown methodology/);
  const s = ws.saveSettings(db, user.id, "sofia", { currency: "ZAR", defaultMethodology: "Kanban", costByCriticality: { high: 150_000 } });
  assert.equal(s.currency, "ZAR");
  assert.equal(s.defaultMethodology, "kanban");
  assert.equal(s.costByCriticality.high, 150_000);
  assert.equal(s.costByCriticality.low, dt.DEFAULT_COSTS.low);
  assert.match(listAudit(db, { userId: user.id, action: "settings.updated" })[0].summary, /currency USD → ZAR/);
  assert.equal(ws.getSettings(db, other.id).currency, "USD", "scoped to the workspace");
});

test("methodology per repository: set in Release Steward beats .releaseiq.yml, which beats the default", () => {
  assert.deepEqual(ws.methodologyFor(db, user.id, repo.id), { repositoryId: repo.id, methodology: "kanban", source: "workspace default", declared: null });
  q.replaceManifests(db, repo.id, [{ path: ".releaseiq.yml", sha: "x", content: "service: payments\nmethodology: Test-Driven Development # we write tests first\n" }]);
  assert.deepEqual(ws.methodologyFor(db, user.id, repo.id), { repositoryId: repo.id, methodology: "tdd", source: ".releaseiq.yml", declared: "tdd" });
  const set = ws.setRepositoryMethodology(db, user.id, "sofia", repo.id, "waterfall");
  assert.equal(set.methodology, "waterfall");
  assert.equal(set.source, "set in Release Steward");
  assert.match(listAudit(db, { userId: user.id, action: "settings.methodology" })[0].summary, /TDD → Waterfall/);
  assert.throws(() => ws.setRepositoryMethodology(db, user.id, "sofia", repo.id, "cowboy"), /Unknown methodology/);
  assert.throws(() => ws.setRepositoryMethodology(db, other.id, "eve", repo.id, "scrum"), /not found/, "another workspace can't change it");
  assert.equal(ws.setRepositoryMethodology(db, user.id, "sofia", repo.id, null).source, ".releaseiq.yml", "clearing falls back to the file");
  ws.setRepositoryMethodology(db, user.id, "sofia", repo.id, "waterfall");
});

test("the newer .releasesteward.yml wins over the older .releaseiq.yml; the old one still works on its own", () => {
  ws.setRepositoryMethodology(db, user.id, "sofia", repo.id, null);
  q.replaceManifests(db, repo.id, [
    { path: ".releaseiq.yml", sha: "x", content: "methodology: Test-Driven Development\n" },
    { path: ".releasesteward.yml", sha: "y", content: "methodology: scrum\n" },
  ]);
  assert.deepEqual(ws.methodologyFor(db, user.id, repo.id), { repositoryId: repo.id, methodology: "scrum", source: ".releasesteward.yml", declared: "scrum" });
  q.replaceManifests(db, repo.id, [{ path: ".releaseiq.yml", sha: "x", content: "methodology: Test-Driven Development\n" }]);
  assert.equal(ws.methodologyFor(db, user.id, repo.id).source, ".releaseiq.yml");
  ws.setRepositoryMethodology(db, user.id, "sofia", repo.id, "waterfall");
});

test("applying a methodology's preset updates the workspace policies and is audited", () => {
  const r = ws.applyPreset(db, user.id, "sofia", "Waterfall");
  const waterfall = m.METHODOLOGY_BY_ID.get("waterfall")!;
  assert.equal(r.applied, waterfall.preset.length);
  const settings = new Map(gov.getPolicySettings(db, user.id).map((s) => [s.key, s]));
  assert.equal(settings.get("deploy-window")!.mode, "block");
  assert.equal(settings.get("documented")!.params.maxUndocumented, 10);
  assert.equal(settings.get("rollback-plan")!.mode, "block");
  assert.match(listAudit(db, { userId: user.id, action: "settings.preset_applied" })[0].summary, /Waterfall policy preset/);
  assert.ok(listAudit(db, { userId: user.id, action: "policy.updated" }).length >= 3);
  assert.throws(() => ws.applyPreset(db, user.id, "sofia", "nope"), /Unknown methodology/);
});

test("service downtime cost: set, validate, clear; audited with the currency", () => {
  assert.throws(() => ws.setServiceCost(db, user.id, "sofia", "Bad Service!", 10), /Unknown service/);
  assert.throws(() => ws.setServiceCost(db, user.id, "sofia", "payments", "a lot"), /number/);
  assert.deepEqual(ws.setServiceCost(db, user.id, "sofia", "payments", 250_000), { payments: 250_000 });
  assert.match(listAudit(db, { userId: user.id, action: "settings.service_cost" })[0].summary, /payments: downtime cost default → 250000 ZAR\/hour/);
  assert.deepEqual(ws.setServiceCost(db, user.id, "sofia", "payments", null), {});
  ws.setServiceCost(db, user.id, "sofia", "payments", 250_000);
  assert.deepEqual(ws.serviceCosts(db, other.id), {}, "scoped to the workspace");
});

test("release insights: conformance with the repository's methodology and the cost of failure", () => {
  const d = liveDetail(db, user.id, "live-2", (r, rel) => loadAssessmentDocument(db, r, rel))!;
  gov.syncApprovals(db, user.id);
  const g = gov.governanceFor(db, user.id, { type: "release", repositoryId: d.repositoryId, ref: d.releaseId!, author: d.author, assessment: d.assessment });
  const ins = liveInsights(db, user.id, d, g, null);
  assert.equal(ins.methodology.setting.methodology, "waterfall");
  assert.equal(ins.methodology.conformance?.methodology.id, "waterfall");
  assert.ok(ins.methodology.conformance!.results.some((r) => r.id === "approvals"));
  assert.ok(ins.downtime, "the released service is in the graph");
  assert.equal(ins.downtime!.currency, "ZAR");
  assert.equal(ins.downtime!.lines[0].service, "payments");
  assert.equal(ins.downtime!.lines[0].costPerHour, 250_000);
  assert.equal(ins.downtime!.lines[0].costSource, "set");
  assert.ok(ins.downtime!.expected > 0 && ins.downtime!.expected <= ins.downtime!.ifFails && ins.downtime!.ifFails <= ins.downtime!.worstCase);
});

test("demo insights: every demo release has a methodology and a cost of failure", () => {
  for (const r of demoReleases) {
    const ins = demoInsights(r);
    assert.ok(ins.methodology.conformance, r.id);
    assert.ok(ins.downtime, r.id);
    assert.ok(ins.downtime!.worstCase >= ins.downtime!.ifFails, r.id);
  }
  const pay = demoInsights(demoReleases.find((r) => r.service === "payments-api")!);
  assert.equal(pay.methodology.conformance!.methodology.id, "scrum");
  assert.ok(pay.downtime!.lines.length > 3, "payments-api has a wide blast radius");
});
