// Work item connectors (Jira, Azure DevOps): reference detection, connector settings, fetching the
// parent chain, linked work for a release, the traceability policy and methodology practice.
// Simulated GitHub, Jira and Azure DevOps APIs; in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const refs = await import("../lib/workitems/refs");

// ------------------------------------------------------------------ reference detection (pure)
test("finds Jira keys and Azure Boards references in titles, branches, bodies and links", () => {
  const r = refs.refsIn([
    "PAY-1182: settlement retries [SEC-311]",
    "feature/PAY-1190-multi-currency",
    "Fixes AB#4321 and ab#77. See https://dev.azure.com/acme/Payments/_workitems/edit/555 and https://acme.atlassian.net/browse/LED-80",
  ]);
  const labels = r.map((x) => `${x.kind}:${x.key}`).sort();
  assert.deepEqual(labels, ["azure:4321", "azure:555", "azure:77", "jira:LED-80", "jira:PAY-1182", "jira:PAY-1190", "jira:SEC-311"]);
});

test("ignores things that only look like Jira keys", () => {
  const text = "Upgrade to UTF-8 and SHA-256, ISO-27001 control, CVE-2024-3094 patched, HTTP-2 enabled, TLS-13, PCI-4 scope; PR-12; 3-way merge; abc-123; ABC-2024-11 dates";
  assert.deepEqual(refs.extractRefs(text), []);
});

test("project keys restrict what counts as a Jira key", () => {
  assert.deepEqual(refs.extractRefs("PAY-1 and OPS-2", { jiraProjects: ["pay"] }).map((x) => x.key), ["PAY-1"]);
  assert.deepEqual(refs.extractRefs("CVE-12 counts only if you say so", { jiraProjects: ["CVE"] }).map((x) => x.key), ["CVE-12"]);
});

test("tracker type names map onto one hierarchy", () => {
  assert.equal(refs.levelOf("Epic"), "epic");
  assert.equal(refs.levelOf("Feature"), "feature");
  assert.equal(refs.levelOf("User Story"), "story");
  assert.equal(refs.levelOf("Product Backlog Item"), "story");
  assert.equal(refs.levelOf("Sub-task"), "task");
  assert.equal(refs.levelOf("Bug"), "bug");
  assert.equal(refs.levelOf("Spike"), "other");
});

// ------------------------------------------------------------------ fake GitHub + Jira + Azure DevOps
const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pr = (n: number, title: string, body: string, head: string, merged: string) => ({ id: 6000 + n, number: n, title, body, state: "closed", draft: false, user: { login: "maya" }, head: { ref: head, sha: `h${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: [], html_url: "#", created_at: iso("2026-11-15T09:00:00"), updated_at: iso(merged), closed_at: iso(merged), merged_at: iso(merged) });
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release documented for auditors and the change board.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Settlement retries and the payments dashboard, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  pulls: [
    pr(3, "PAY-4: retry failed settlements", "Implements the retry subtask with tests.", "feature/PAY-4-retries", "2026-11-16T10:00:00"),
    pr(5, "Payments dashboard", "Delivers AB#101. Screenshots attached.", "feat/dashboard", "2026-11-17T10:00:00"),
    pr(6, "Tidy logging", "Small clean-up with no ticket.", "chore/logging", "2026-11-18T10:00:00"),
    pr(7, "Fix rounding", "Fixes PAY-404 which nobody can see.", "fix/rounding", "2026-11-19T10:00:00"),
  ],
  commits: [commit("c7", "Fix rounding (#7)", iso("2026-11-19T10:00:00")), commit("c6", "Tidy logging (#6)", iso("2026-11-18T10:00:00")), commit("c5", "Payments dashboard (#5)", iso("2026-11-17T10:00:00")), commit("c3", "PAY-4: retry failed settlements (#3)", iso("2026-11-16T10:00:00")), commit("c0", "chore: init", iso("2026-11-05T10:00:00"))],
};
const jira: Record<string, unknown> = {
  "PAY-1": { key: "PAY-1", fields: { summary: "Multi-currency payments", issuetype: { name: "Epic" }, status: { name: "In Progress", statusCategory: { key: "indeterminate" } } } },
  "PAY-3": { key: "PAY-3", fields: { summary: "Settlement retries", issuetype: { name: "Story" }, status: { name: "Done", statusCategory: { key: "done" } }, parent: { key: "PAY-1" } } },
  "PAY-4": { key: "PAY-4", fields: { summary: "Retry failed settlements", issuetype: { name: "Sub-task" }, status: { name: "Done", statusCategory: { key: "done" } }, parent: { key: "PAY-3" } } },
};
const azure: Record<string, unknown> = {
  "101": { id: 101, fields: { "System.WorkItemType": "Task", "System.Title": "Build dashboard UI", "System.State": "Active", "System.TeamProject": "Payments" }, relations: [{ rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://dev.azure.com/acme/_apis/wit/workItems/100" }] },
  "100": { id: 100, fields: { "System.WorkItemType": "User Story", "System.Title": "Payments dashboard", "System.State": "Resolved", "System.TeamProject": "Payments" }, relations: [{ rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://dev.azure.com/acme/_apis/wit/workItems/50" }] },
  "50": { id: 50, fields: { "System.WorkItemType": "Feature", "System.Title": "Operations insight", "System.State": "New", "System.TeamProject": "Payments" }, relations: [] },
};
const calls: { url: string; auth: string | null }[] = [];
let jiraAuthOk = true;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const auth = new Headers(init?.headers).get("authorization");
  if (url.host === "acme.atlassian.net" || url.host === "dev.azure.com") calls.push({ url: url.href, auth });
  if (url.host === "acme.atlassian.net") {
    if (!jiraAuthOk) return ok({ message: "Unauthorized" }, 401);
    if (path === "/rest/api/3/myself") return ok({ displayName: "Sofia García" });
    const m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/);
    if (m) return jira[m[1]] ? ok(jira[m[1]]) : ok({ errorMessages: ["Issue does not exist"] }, 404);
    return ok({}, 404);
  }
  if (url.host === "dev.azure.com") {
    if (path === "/acme/_apis/projects") return ok({ count: 1, value: [{ name: "Payments" }] });
    if (path === "/acme/_apis/wit/workitems") return ok({ value: (url.searchParams.get("ids") ?? "").split(",").map((id) => azure[id] ?? null) });
    return ok({}, 404);
  }
  const page = url.searchParams.get("page");
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && path.endsWith("/hooks")) return ok([]);
  if (method === "POST" && path.endsWith("/hooks")) return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const con = await import("../lib/workitems/connectors");
const links = await import("../lib/workitems/links");
const gov = await import("../lib/governance/store");
const { evaluateConformance } = await import("../lib/methodology");
const { listAudit } = await import("../lib/governance/audit");
const { demoLinkedWork } = await import("../lib/workitems/demo");
const { releases: demoReleases } = await import("../lib/data");
const { loadAssessmentDocument } = await import("../lib/engine");

const db = getDb();
const user = q.upsertUser(db, { id: 51, login: "sofia", name: null, email: null, avatar_url: "" });
const other = q.upsertUser(db, { id: 52, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, { id: 4242, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });

test("setup: import and score (no connectors yet, so nothing is fetched)", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  assert.equal(calls.length, 0);
});

const release = () => {
  const a = loadAssessmentDocument(db, repo.id, 2)!.assessment;
  return { type: "release" as const, repositoryId: repo.id, ref: 2, assessment: a };
};

test("without a connector, references are still found and shown as unresolved", () => {
  const w = links.linkedWork(db, user.id, release());
  assert.deepEqual(w.pulls.map((p) => [p.number, p.refs]), [[3, ["PAY-4"]], [5, ["AB#101"]], [6, []], [7, ["PAY-404"]]]);
  assert.equal(w.linkedPulls, 3);
  assert.equal(w.totalPulls, 4);
  assert.equal(w.tree.length, 0);
  assert.ok(w.unresolved.every((u) => u.reason === "no connector"));
});

// ------------------------------------------------------------------ connectors
test("connector settings: validated; the token is encrypted and never listed", () => {
  assert.throws(() => con.saveConnector(db, user.id, "sofia", { kind: "gitlab", baseUrl: "https://x" }), /kind/);
  assert.throws(() => con.saveConnector(db, user.id, "sofia", { kind: "jira", baseUrl: "http://acme.atlassian.net", token: "t" }), /https/);
  assert.throws(() => con.saveConnector(db, user.id, "sofia", { kind: "jira", baseUrl: "https://acme.atlassian.net" }), /token/);
  assert.throws(() => con.saveConnector(db, user.id, "sofia", { kind: "azure", baseUrl: "https://dev.azure.com/", token: "t" }), /organisation/);
  const j = con.saveConnector(db, user.id, "sofia", { kind: "jira", baseUrl: "https://acme.atlassian.net/", username: "sofia@contoso.com", token: "jira-secret-token", projects: ["pay", "bad key!"] });
  assert.equal(j.baseUrl, "https://acme.atlassian.net");
  assert.deepEqual(j.projects, ["PAY"]);
  const a = con.saveConnector(db, user.id, "sofia", { kind: "azure", baseUrl: "https://dev.azure.com/acme", token: "ado-secret-pat" });
  assert.equal(a.kind, "azure");
  const stored = JSON.stringify(db.prepare("SELECT * FROM work_item_connectors").all());
  assert.doesNotMatch(stored, /jira-secret-token|ado-secret-pat/, "tokens are encrypted at rest");
  assert.doesNotMatch(JSON.stringify(con.listConnectors(db, user.id)), /secret/);
  assert.doesNotMatch(JSON.stringify(listAudit(db, { userId: user.id, action: "connector" })), /jira-secret-token|ado-secret-pat/);
  // updating without a token keeps the stored one
  con.saveConnector(db, user.id, "sofia", { kind: "jira", baseUrl: "https://acme.atlassian.net", username: "sofia@contoso.com", projects: ["PAY"] });
  assert.equal(con.listConnectors(db, other.id).length, 0, "scoped to the workspace");
});

test("connection test: Basic auth with email + token (Jira Cloud), ':' + PAT (Azure DevOps); 401 explained", async () => {
  calls.length = 0;
  assert.deepEqual(await con.testConnector(db, user.id, "jira"), { ok: true, detail: "Connected as Sofia García." });
  assert.equal(calls[0].auth, `Basic ${Buffer.from("sofia@contoso.com:jira-secret-token").toString("base64")}`);
  const az = await con.testConnector(db, user.id, "azure");
  assert.equal(az.ok, true);
  assert.match(az.detail, /Payments/);
  assert.equal(calls[1].auth, `Basic ${Buffer.from(":ado-secret-pat").toString("base64")}`);
  jiraAuthOk = false;
  const bad = await con.testConnector(db, user.id, "jira");
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /401/);
  assert.match(con.listConnectors(db, user.id).find((c) => c.kind === "jira")!.lastError!, /401/);
  jiraAuthOk = true;
});

test("refreshing fetches each item and walks up to the epic; missing items are recorded", async () => {
  calls.length = 0;
  const r = await con.refreshWorkItems(db, user.id, links.recentRepoRefs(db, user.id, repo.id));
  assert.deepEqual(r.errors, []);
  const jiraCalls = calls.filter((c) => c.url.includes("atlassian")).map((c) => new URL(c.url).pathname.split("/").pop());
  assert.deepEqual(jiraCalls.sort(), ["PAY-1", "PAY-3", "PAY-4", "PAY-404", "field"], "sub-task → story → epic, plus the missing one, plus finding the sprint field once");
  const azureCalls = calls.filter((c) => c.url.includes("dev.azure.com"));
  assert.equal(azureCalls.length, 3, "task → story → feature, one batch per level");
  // cached: a second refresh within the freshness window makes no calls
  calls.length = 0;
  await con.refreshWorkItems(db, user.id, links.recentRepoRefs(db, user.id, repo.id));
  assert.equal(calls.length, 0);
});

test("linked work for a release: an epic → story → sub-task tree, plus Azure task → story → feature", () => {
  const w = links.linkedWork(db, user.id, release());
  assert.deepEqual(w.connectors.sort(), ["azure", "jira"]);
  const flat = (ns: typeof w.tree, d = 0): string[] => ns.flatMap((n) => [`${"  ".repeat(d)}${n.type} ${n.key} ${n.status}${n.referenced ? " *" : ""}`, ...flat(n.children, d + 1)]);
  assert.deepEqual(flat(w.tree), [
    "Epic PAY-1 In Progress",
    "  Story PAY-3 Done",
    "    Sub-task PAY-4 Done *",
    "Feature 50 New",
    "  User Story 100 Resolved",
    "    Task 101 Active *",
  ]);
  assert.equal(w.tree[1].children[0].children[0].url, "https://dev.azure.com/acme/Payments/_workitems/edit/101");
  assert.equal(w.tree[0].url, "https://acme.atlassian.net/browse/PAY-1");
  assert.deepEqual(w.unresolved.map((u) => [u.ref.key, u.reason]), [["PAY-404", "not found"]]);
});

// ------------------------------------------------------------------ policy + methodology
test("traceability policy: off by default; when on, an unlinked PR fails it", () => {
  const s = release();
  const g = gov.governanceFor(db, user.id, { ...s, author: "sofia", assessment: s.assessment });
  assert.deepEqual(g.traceability, { linked: 3, total: 4 });
  assert.equal(g.gate.results.find((r) => r.key === "work-items-linked")!.outcome, "off");
  gov.savePolicySetting(db, user.id, "sofia", "work-items-linked", "block", { minLinked: 100 });
  const g2 = gov.governanceFor(db, user.id, { ...s, author: "sofia", assessment: s.assessment });
  const r = g2.gate.results.find((x) => x.key === "work-items-linked")!;
  assert.equal(r.outcome, "blocked");
  assert.match(r.detail, /1 of 4 pull requests reference no work item/);
  gov.savePolicySetting(db, user.id, "sofia", "work-items-linked", "warn", { minLinked: 75 });
  assert.equal(gov.governanceFor(db, user.id, { ...s, author: "sofia", assessment: s.assessment }).gate.results.find((x) => x.key === "work-items-linked")!.outcome, "pass");
});

test("methodology: Scrum, BDD, Waterfall and SAFe check that work is traced to stories", () => {
  const s = release();
  const scrum = evaluateConformance("scrum", { kind: "release", signals: s.assessment.signals, traceability: { linked: 3, total: 4 } })!;
  assert.equal(scrum.results.find((r) => r.id === "traced")!.status, "partial", "75% against an 80% target");
  const waterfall = evaluateConformance("waterfall", { kind: "release", signals: s.assessment.signals, traceability: { linked: 4, total: 4 } })!;
  assert.equal(waterfall.results.find((r) => r.id === "traced")!.status, "met");
  const unknown = evaluateConformance("safe", { kind: "release", signals: s.assessment.signals })!;
  assert.equal(unknown.results.find((r) => r.id === "traced")!.status, "na");
  assert.equal(evaluateConformance("kanban", { kind: "release", signals: s.assessment.signals, traceability: { linked: 0, total: 4 } })!.results.some((r) => r.id === "traced"), false, "Kanban doesn't require it");
});

test("a GitHub sync refreshes work items when a connector is set up", async () => {
  db.prepare("UPDATE work_items SET fetched_at = '2000-01-01T00:00:00.000Z'").run();
  calls.length = 0;
  const s = await live.syncRepository(repo.id, { reason: "webhook" }, db);
  assert.equal(s.status, "succeeded", s.error);
  assert.ok(calls.some((c) => c.url.includes("atlassian")) && calls.some((c) => c.url.includes("dev.azure.com")));
});

test("removing a connector drops its token and cached items", () => {
  con.removeConnector(db, user.id, "sofia", "azure");
  assert.equal(con.listConnectors(db, user.id).length, 1);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM work_items WHERE key = '101'").get() as { n: number }).n, 0);
  const w = links.linkedWork(db, user.id, release());
  assert.ok(w.unresolved.some((u) => u.ref.key === "101" && u.reason === "no connector"));
  assert.throws(() => con.removeConnector(db, user.id, "sofia", "azure"), /not found/);
});

// ------------------------------------------------------------------ demo
test("demo releases are linked to a sample Jira hierarchy, with one unlinked PR where there are several", () => {
  for (const r of demoReleases) {
    const w = demoLinkedWork(r);
    assert.equal(w.tree[0].level, "epic", r.id);
    assert.equal(w.tree[0].children[0].level, "feature", r.id);
    assert.ok(w.refs.length === r.tickets.length, r.id);
    if (r.changes.length > 2) assert.equal(w.linkedPulls, w.totalPulls - 1, r.id);
  }
  assert.deepEqual(demoLinkedWork(demoReleases[0]), demoLinkedWork(demoReleases[0]), "deterministic");
});
