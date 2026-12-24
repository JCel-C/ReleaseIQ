// Custom methodologies: the definition format (validation, YAML/JSON round trip), building blocks,
// custom rules, weights and stage gates; then each organisation's own methodologies with versions,
// plan limits, assignment, .releaseiq.yml, required approvals and archiving.
// In-memory SQLite, simulated GitHub. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq.example.test";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const m = await import("../lib/methodology");
const schema = await import("../lib/methodology/schema");
type SignalSnapshot = import("../lib/engine/types").SignalSnapshot;
const sig = (o: Partial<SignalSnapshot> = {}): SignalSnapshot => ({
  pullCount: 4, commitCount: 8, authorCount: 2, firstTimeAuthors: 0, daysSincePrevious: 6, semverBump: "minor", categories: {}, breakingChanges: 0, reverts: 0, hotfixes: 0,
  unlinkedCommitRatio: 0, fastMergedPulls: 0, undocumentedPullRatio: 0, flaggedChanges: 0, testChanges: 4, scopes: [], publishedWeekday: 2, publishedHourUtc: 10, windowCovered: true, ...o,
});

const CONTOSO = `
id: contoso-delivery
name: Contoso Delivery Framework
short: CDF
summary: Two-week increments, SIT and UAT before production, CAB for every release.
practices:
  - id: increments
    use: cadence
    params: { days: 14 }
  - id: reviewed
    use: peer-review
    weight: 3
  - id: traced
    use: traced
    params: { min: 1 }
  - id: no-newcomers-alone
    use: rule
    name: New joiners pair on releases
    params: { metric: first_time_authors, max: 0 }
  - id: uat-first
    use: environment
    params: { environment: uat }
gates:
  - id: build
    name: Built and reviewed
    requires: { practices: [reviewed], pipeline: true }
  - id: uat
    name: UAT passed
    requires: { environment: uat }
  - id: cab
    name: CAB sign-off
    requires: { approvals: [Change Advisory Board] }
required_approvals: [Change Advisory Board]
preset:
  - { key: approvals-complete, mode: block }
  - { key: work-items-linked, mode: block, params: { minLinked: 100 } }
`;

// ------------------------------------------------------------------ the format
test("every built-in is a valid definition and survives a YAML and JSON round trip", () => {
  for (const def of m.BUILTIN_DEFS) {
    const v = schema.validateDefinition(def);
    assert.ok(v.ok, `${def.id}: ${JSON.stringify(v.errors)}`);
    const y = schema.parseDefinitionText(schema.toYaml(def));
    assert.ok(y.ok && JSON.stringify(y.def.practices) === JSON.stringify(v.ok && v.def.practices), `${def.id} YAML round trip`);
    assert.ok(schema.parseDefinitionText(schema.toJson(def)).ok, `${def.id} JSON round trip`);
  }
  const blocks = new Set(m.BLOCKS.map((b) => b.id));
  assert.equal(blocks.size, m.BLOCKS.length);
});

test("an enterprise methodology imports from YAML: practices, gates, required approvals and preset", () => {
  const v = schema.parseDefinitionText(CONTOSO, { custom: true });
  assert.ok(v.ok, JSON.stringify(v.errors));
  const def = v.def!;
  assert.deepEqual([def.id, def.short, def.practices.length, def.gates!.length], ["contoso-delivery", "CDF", 5, 3]);
  assert.deepEqual(def.requiredApprovals, ["Change Advisory Board"], "snake_case keys accepted");
  assert.deepEqual(def.practices.find((p) => p.id === "increments")!.params, { days: 14 });
  const c = m.compile(def, { custom: true, version: 1 });
  assert.equal(c.id, "custom:contoso-delivery");
  assert.equal(c.practices.find((p) => p.id === "no-newcomers-alone")!.name, "New joiners pair on releases");
  assert.equal(c.practices.find((p) => p.id === "uat-first")!.name, "Deployed to uat first");
});

test("validation points at the exact problem, in plain English", () => {
  const errs = (o: unknown, custom = true) => { const v = schema.validateDefinition(o, { custom }); return v.ok ? [] : v.errors.map((e) => `${e.path}: ${e.message}`); };
  const base = { id: "acme", name: "Acme way", practices: [{ id: "p", use: "peer-review" }] };
  assert.deepEqual(errs(base), []);
  assert.match(errs({ ...base, id: "Acme Way!" })[0], /^id: must be a short id/);
  assert.match(errs({ ...base, id: "scrum" })[0], /built-in methodology/);
  assert.match(errs({ ...base, practices: [{ id: "p", use: "pair-programming" }] })[0], /isn't a building block\. Use one of: tests, small-batch/);
  assert.match(errs({ ...base, practices: [{ id: "p", use: "small-batch", params: { maximum: 3 } }] })[0], /practices\[0\]\.params\.maximum: Small batches has no setting "maximum"\. Settings: max/);
  assert.match(errs({ ...base, practices: [{ id: "p", use: "traced", params: { min: 80 } }] })[0], /write 0\.8 for 80%/);
  assert.match(errs({ ...base, practices: [{ id: "p", use: "rule", params: { metric: "pull_count" } }] })[0], /needs max or min/);
  assert.match(errs({ ...base, practices: [{ id: "p", use: "rule", params: { metric: "lines", max: 1 } }] })[0], /must be one of: pull_count/);
  assert.match(errs({ ...base, requiredApprovals: ["Head of IT"] })[0], /"Head of IT" isn't a role/);
  assert.match(errs({ ...base, gates: [{ id: "g", name: "Gate", requires: { practices: ["nope"] } }] })[0], /no practice with id "nope"/);
  assert.match(errs({ ...base, gates: [{ id: "g", name: "Gate", requires: {} }] })[0], /at least one requirement/);
  assert.match(errs({ ...base, preset: [{ key: "max-risk", mode: "block", params: { max: 500 } }] })[0], /must be a number from 10 to 100/);
  assert.match(errs({ ...base, practices: [{ id: "p", use: "peer-review" }, { id: "p", use: "tests" }] })[0], /"p" is used twice/);
  const y = schema.parseDefinitionText("id: x\npractices: [\n  - broken");
  assert.equal(y.ok, false);
  assert.match(`${y.errors[0].path} ${y.errors[0].message}`, /line \d+.*Couldn't read it as YAML or JSON/);
});

test("custom rules, weights and the new blocks are scored by the same engine", () => {
  const c = m.compile(schema.parseDefinitionText(CONTOSO, { custom: true }).def!, { custom: true });
  const ctx = { kind: "release" as const, signals: sig({ firstTimeAuthors: 1, unlinkedCommitRatio: 0.5 }), traceability: { linked: 4, total: 4 }, deployedTo: ["staging"] };
  const r = m.evaluateConformance(c, ctx)!;
  const st = Object.fromEntries(r.results.map((x) => [x.id, x.status]));
  assert.deepEqual(st, { increments: "met", reviewed: "missed", traced: "met", "no-newcomers-alone": "missed", "uat-first": "met" }, "staging is beyond uat");
  // weights: reviewed counts 3×: (1 + 0 + 1 + 0 + 1) / (1 + 3 + 1 + 1 + 1) = 3/7
  assert.equal(r.score, 43);
  assert.equal(r.methodology.id, "custom:contoso-delivery");
  assert.match(r.results.find((x) => x.id === "no-newcomers-alone")!.detail, /First-time authors: 1 \(limit 0\)/);
});

test("stage gates: passed in order, pending while waiting, blocked on a failure", () => {
  const c = m.compile(schema.parseDefinitionText(CONTOSO, { custom: true }).def!, { custom: true });
  const base = { kind: "release" as const, signals: sig(), traceability: { linked: 4, total: 4 } };
  const early = m.evaluateConformance(c, { ...base, pipelines: { runs: 2, passed: 2, failed: 0, running: 0 }, deployedTo: ["development"], approvals: [{ role: "Change Advisory Board", status: "pending" }] })!;
  assert.deepEqual(early.gates!.map((g) => g.status), ["passed", "pending", "pending"]);
  assert.equal(early.stage, "Built and reviewed");
  assert.match(early.gates![1].detail, /Waiting for deployment to uat/);
  const done = m.evaluateConformance(c, { ...base, pipelines: { runs: 2, passed: 2, failed: 0, running: 0 }, deployedTo: ["uat", "production"], approvals: [{ role: "Change Advisory Board", status: "approved" }] })!;
  assert.deepEqual([done.gates!.every((g) => g.status === "passed"), done.stage], [true, "CAB sign-off"]);
  const failed = m.evaluateConformance(c, { ...base, pipelines: { runs: 2, passed: 1, failed: 1, running: 0 }, approvals: [{ role: "Change Advisory Board", status: "rejected" }] })!;
  assert.deepEqual(failed.gates!.map((g) => g.status), ["blocked", "pending", "blocked"]);
  assert.equal(failed.stage, null);
  assert.match(failed.gates![0].detail, /Blocked: 1 pipeline failed/);
  assert.equal(m.evaluateConformance("scrum", base)!.gates, undefined, "no gates, no gate results");
});

test("the JSON Schema covers every block, metric and role", () => {
  const js = schema.definitionJsonSchema() as { properties: { practices: { items: { oneOf: unknown[] } } } };
  assert.equal(js.properties.practices.items.oneOf.length, m.BLOCKS.length);
  assert.match(JSON.stringify(js), /first_time_authors/);
  assert.match(JSON.stringify(js), /Change Advisory Board/);
});

// ------------------------------------------------------------------ the organisation's own
// Fixture dates are written as of early December 2026 and shifted so that the
// latest one is a day ago: releases stay inside the recent-release window.
const SHIFT_MS = Date.now() - Date.parse("2026-12-03T10:00:00Z");
const iso = (d: string) => new Date(Date.parse(`${d}Z`) + SHIFT_MS).toISOString();
const gh = {
  releases: [
    { id: 11, tag_name: "v1.0.0", name: "v1.0.0", body: "First release, documented and tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "dev" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 12, tag_name: "v1.1.0", name: "v1.1.0", body: "Retries, documented and tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "dev" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  pulls: [{ id: 301, number: 3, title: "PAY-1: retries", body: "Adds retries with tests.", state: "closed", draft: false, user: { login: "dev" }, head: { ref: "feat/x", sha: "h3" }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-15T09:00:00"), updated_at: iso("2026-11-16T10:00:00"), closed_at: iso("2026-11-16T10:00:00"), merged_at: iso("2026-11-16T10:00:00") }],
  commits: [
    { sha: "3c1".padStart(40, "0"), html_url: "#", commit: { message: "PAY-1: retries (#3)", author: { name: "dev", email: "", date: iso("2026-11-16T10:00:00") }, committer: { date: iso("2026-11-16T10:00:00") } }, author: { login: "dev" }, parents: [{ sha: "p" }] },
    { sha: "3c0".padStart(40, "0"), html_url: "#", commit: { message: "chore: init", author: { name: "dev", email: "", date: iso("2026-11-05T10:00:00") }, committer: { date: iso("2026-11-05T10:00:00") } }, author: { login: "dev" }, parents: [{ sha: "p" }] },
  ],
};
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  const mm = url.pathname.match(/^\/repos\/acme\/payments\/(pulls|commits|releases)$/);
  if ((init?.method ?? "GET") === "GET" && mm) return ok(url.searchParams.get("page") ? [] : gh[mm[1] as "pulls"]);
  if (url.pathname.endsWith("/hooks")) return ok(init?.method === "POST" ? { id: 1, config: { url: "x" }, events: [], active: true } : [], init?.method === "POST" ? 201 : 200);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const custom = await import("../lib/methodology/custom");
const assign = await import("../lib/methodology/assign");
const ws = await import("../lib/workspace");
const org = await import("../lib/org");
const gov = await import("../lib/governance/store");
const { listAudit } = await import("../lib/governance/audit");

const db = getDb();
const owner = q.upsertUser(db, { id: 4101, login: "acme-owner", name: "Acme", email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 4102, login: "globex", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, owner.id, encrypt("gho_test"), "bearer", "repo");
const repo = q.connectRepository(db, owner.id, { id: 9301, name: "payments", full_name: "acme/payments", owner: { login: "acme" }, description: null, private: true, default_branch: "main", language: null, html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
org.createOrg(db, owner.id, "acme-owner", { name: "Acme Bank" });

test("setup: import and score", async () => {
  assert.equal((await live.syncRepository(repo.id, { reason: "manual" }, db)).status, "succeeded");
});

test("an organisation imports its methodology; saving again with changes publishes version 2", () => {
  const r = custom.saveCustom(db, owner.id, "acme-owner", { text: CONTOSO, source: "import" });
  assert.deepEqual([r.created, r.methodology.version, r.methodology.id], [true, 1, "custom:contoso-delivery"]);
  assert.match(listAudit(db, { userId: owner.id, action: "methodology.created" })[0].summary, /Created the methodology Contoso Delivery Framework \(5 practices, 3 gates\) from import/);
  assert.equal(custom.saveCustom(db, owner.id, "acme-owner", { text: CONTOSO }).unchanged, true, "same definition: no new version");
  const edited = CONTOSO.replace("params: { days: 14 }", "params: { days: 10 }").replace("  - id: uat-first\n    use: environment\n    params: { environment: uat }\n", "");
  const r2 = custom.saveCustom(db, owner.id, "acme-owner", { text: edited, note: "Shorter increments" });
  assert.equal(r2.methodology.version, 2);
  assert.deepEqual(r2.changes, ["removed practice uat-first", "changed practice increments"]);
  assert.match(listAudit(db, { userId: owner.id, action: "methodology.version_published" })[0].summary, /Published version 2 of Contoso Delivery Framework: removed practice uat-first; changed practice increments/);
  assert.deepEqual(custom.versionsOf(db, owner.id, "contoso-delivery").map((v) => v.version), [2, 1]);
  assert.equal(custom.getCustom(db, owner.id, "contoso-delivery", 1)!.definition.practices.length, 5, "old versions stay readable");
  assert.equal(custom.resolveMethodology(db, owner.id, "custom:contoso-delivery")!.version, 2, "latest version is in use");
  assert.equal(custom.resolveMethodology(db, other.id, "custom:contoso-delivery"), null, "other organisations can't see it");
});

test("invalid imports are refused with the field-level errors", () => {
  assert.throws(() => custom.saveCustom(db, owner.id, "acme-owner", { text: "id: acme-way\nname: Acme way\npractices: []" }), (e: Error & { errors?: { path: string }[] }) => /1 problem/.test(e.message) && e.errors![0].path === "practices");
});

test("plan limits: the free trial includes one custom methodology", () => {
  assert.throws(() => custom.saveCustom(db, owner.id, "acme-owner", { definition: { id: "second", name: "Second way", practices: [{ id: "p", use: "tests" }] } }), /Free trial plan includes 1 custom methodology/);
  org.platformUpdate(db, org.orgOf(db, owner.id)!.id, "JCel-C", { plan: "business" });
  assert.equal(custom.saveCustom(db, owner.id, "acme-owner", { definition: { id: "second", name: "Second way", practices: [{ id: "p", use: "tests" }] } }).created, true);
  assert.deepEqual(custom.listCustom(db, owner.id).map((c) => c.slug), ["contoso-delivery", "second"]);
});

test("assign it to a repository by id, name or in .releaseiq.yml; presets apply from it", () => {
  assert.equal(custom.resolveMethodologyId(db, owner.id, "Contoso Delivery Framework"), "custom:contoso-delivery");
  assert.equal(custom.resolveMethodologyId(db, owner.id, "CDF"), "custom:contoso-delivery");
  db.prepare("INSERT INTO repository_manifests (repository_id, path, sha, content) VALUES (?, '.releaseiq.yml', 'abc', ?) ON CONFLICT DO UPDATE SET content = excluded.content").run(repo.id, "methodology: contoso-delivery\n");
  assert.deepEqual(assign.methodologyFor(db, owner.id, repo.id), { repositoryId: repo.id, methodology: "custom:contoso-delivery", source: ".releaseiq.yml", declared: "custom:contoso-delivery" });
  ws.setRepositoryMethodology(db, owner.id, "acme-owner", repo.id, "second");
  assert.equal(assign.methodologyFor(db, owner.id, repo.id).methodology, "custom:second");
  ws.setRepositoryMethodology(db, owner.id, "acme-owner", repo.id, "custom:contoso-delivery");
  assert.equal(ws.applyPreset(db, owner.id, "acme-owner", "custom:contoso-delivery").applied, 2);
  assert.equal(gov.getPolicySettings(db, owner.id).find((p) => p.key === "work-items-linked")!.mode, "block");
});

test("roles the methodology requires are requested for every change, with the reason", () => {
  gov.syncApprovals(db, owner.id);
  const cab = db.prepare("SELECT reason, status FROM approvals WHERE user_id = ? AND role = 'Change Advisory Board'").all(owner.id) as { reason: string; status: string }[];
  assert.ok(cab.length >= 1);
  assert.match(cab[0].reason, /Required by Contoso Delivery Framework \(version 2\) for every change/);
});

test("archiving is refused while in use, then keeps the history", () => {
  assert.throws(() => custom.archiveCustom(db, owner.id, "acme-owner", "contoso-delivery"), /still in use \(acme\/payments\)/);
  ws.setRepositoryMethodology(db, owner.id, "acme-owner", repo.id, "scrum");
  db.prepare("DELETE FROM repository_manifests WHERE repository_id = ?").run(repo.id);
  custom.archiveCustom(db, owner.id, "acme-owner", "contoso-delivery");
  assert.deepEqual(custom.listCustom(db, owner.id).map((c) => c.slug), ["second"]);
  assert.equal(custom.resolveMethodology(db, owner.id, "custom:contoso-delivery"), null);
  assert.equal(custom.getCustom(db, owner.id, "contoso-delivery", 2)!.archived, true, "history kept");
  assert.equal(custom.saveCustom(db, owner.id, "acme-owner", { text: CONTOSO }).methodology.version, 3, "saving it again brings it back as a new version");
});

test("the example in docs/examples imports cleanly", async () => {
  const { readFileSync } = await import("node:fs");
  const v = schema.parseDefinitionText(readFileSync("docs/examples/contoso-delivery.yml", "utf8"), { custom: true });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepEqual(v.def!.gates!.map((g) => g.id), ["build", "sit", "uat", "cab"]);
});
