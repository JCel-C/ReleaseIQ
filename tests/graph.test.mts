// Dependency graph engine tests. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";

const m = await import("../lib/graph/manifests");
const { buildGraph, mergeEdges } = await import("../lib/graph/build");
const { analyzeImpact, releaseFactor } = await import("../lib/graph/impact");
const { demoGraph } = await import("../lib/graph/demo");

// ------------------------------------------------------------- parsers
test("parsers: package.json, go.mod, requirements.txt, pom.xml (runtime deps only)", () => {
  const pj = m.parsePackageJson(JSON.stringify({ name: "@contoso/payments-api", dependencies: { stripe: "16", pg: "8" }, devDependencies: { jest: "29" } }));
  assert.deepEqual(pj, { name: "@contoso/payments-api", deps: ["pg", "stripe"] });
  const go = m.parseGoMod("module github.com/contoso/payouts-worker\n\nrequire (\n\tgithub.com/contoso/ledger-core v1.4.0\n\tgithub.com/jackc/pgx/v5 v5.5.0\n\tgolang.org/x/text v0.14.0 // indirect\n)\n");
  assert.equal(go.name, "github.com/contoso/payouts-worker");
  assert.deepEqual(go.deps, ["github.com/contoso/ledger-core", "github.com/jackc/pgx/v5"]);
  assert.deepEqual(m.parseRequirements("confluent-kafka>=2.3\n# comment\nboto3==1.34 ; python_version>'3'\n-r base.txt\n").deps, ["boto3", "confluent-kafka"]);
  const pom = m.parsePom("<project><artifactId>pricing-engine</artifactId><dependencies><dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId></dependency><dependency><artifactId>junit</artifactId><scope>test</scope></dependency></dependencies></project>");
  assert.deepEqual(pom, { name: "pricing-engine", deps: ["postgresql"] });
});

test("parsers: catalog-info.yaml and .releaseiq.yml declarations", () => {
  const c = m.parseCatalog(`apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: checkout-web
spec:
  dependsOn:
    - component:default/identity-svc
    - resource:checkout-db
  consumesApis: [payments-v4, pricing-v2]
`);
  assert.equal(c.name, "checkout-web");
  assert.deepEqual(c.dependsOn, [{ name: "identity-svc", resource: false }, { name: "checkout-db", resource: true }]);
  assert.deepEqual(c.consumesApis, ["payments-v4", "pricing-v2"]);
  const r = m.parseReleaseiqYml(`service: payments-api
criticality: high
audience: All payments
dependsOn:
  - ledger-core: api
  - stripe (external): api
  - kafka (external): event
  - identity-svc
`);
  assert.equal(r.service, "payments-api");
  assert.equal(r.criticality, "high");
  assert.deepEqual(r.dependsOn, [
    { name: "ledger-core", external: false, type: "api" },
    { name: "stripe", external: true, type: "api" },
    { name: "kafka", external: true, type: "event" },
    { name: "identity-svc", external: false, type: "runtime" },
  ]);
});

// ------------------------------------------------------------- build
const repos = [
  { repositoryId: 1, name: "payments-api", fullName: "contoso/payments-api", files: {
    ".releaseiq.yml": "service: payments-api\ncriticality: high\naudience: All payments\ndependsOn:\n  - ledger-core: api\n",
    "catalog-info.yaml": "metadata:\n  name: payments-api\nspec:\n  providesApis:\n    - payments-v4\n",
    "package.json": JSON.stringify({ name: "@contoso/payments-api", dependencies: { stripe: "16", kafkajs: "2", "@contoso/ledger-client": "1" } }),
  } },
  { repositoryId: 2, name: "ledger-core", fullName: "contoso/ledger-core", files: { "go.mod": "module github.com/contoso/ledger-core\nrequire github.com/jackc/pgx/v5 v5.5.0\n" } },
  { repositoryId: 3, name: "checkout-web", fullName: "contoso/checkout-web", files: { "catalog-info.yaml": "metadata:\n  name: checkout-web\nspec:\n  consumesApis:\n    - payments-v4\n  dependsOn:\n    - component:fraud-scoring\n" } },
  { repositoryId: 4, name: "payouts-worker", fullName: "contoso/payouts-worker", files: { "go.mod": "module github.com/contoso/payouts-worker\nrequire (\n  github.com/contoso/ledger-core v1.4.0\n)\n" } },
  { repositoryId: 5, name: "mobile-bff", fullName: "contoso/mobile-bff", files: {} },
];
const pulls = [
  { repositoryId: 5, number: 10, title: "Call payments-api refund endpoint from app", body: null },
  { repositoryId: 5, number: 11, title: "Retry payments api timeouts", body: "Handles 504s from payments-api." },
  { repositoryId: 3, number: 20, title: "Update payments-api client", body: "" },
];

test("buildGraph: declared, manifest, external and PR-inferred edges, with evidence", () => {
  const g = buildGraph(repos, pulls);
  const e = (from: string, to: string) => g.edges.find((x) => x.from === from && x.to === to);
  assert.equal(e("payments-api", "ledger-core")?.source, "catalog"); // .releaseiq.yml (+ scoped client reinforces)
  assert.ok(e("payments-api", "ledger-core")!.confidence > 0.95);
  assert.equal(e("checkout-web", "payments-api")?.type, "api"); // consumesApis → provider via providesApis
  assert.equal(e("payouts-worker", "ledger-core")?.source, "manifest"); // go.mod internal module
  assert.equal(e("payments-api", "stripe")?.type, "api");
  assert.equal(e("ledger-core", "postgresql")?.type, "data");
  assert.equal(e("payments-api", "kafka")?.type, "event");
  const mention = e("mobile-bff", "payments-api")!;
  assert.equal(mention.source, "pr-mention");
  assert.equal(mention.type, "api");
  assert.equal(mention.confidence, 0.45); // 2 PRs: 0.35 + 0.1
  assert.deepEqual(mention.evidence.map((x) => x.ref), ["PR #10", "PR #11"]);
  assert.equal(e("checkout-web", "payments-api")!.source, "catalog"); // catalog beats the PR mention…
  assert.ok(e("checkout-web", "payments-api")!.confidence > 0.95); // …and the two sources reinforce
  const fraud = g.nodes.find((n) => n.id === "fraud-scoring")!;
  assert.equal(fraud.connected, false); // declared but not connected: still in the graph
  assert.equal(g.nodes.find((n) => n.id === "stripe")!.kind, "external");
  assert.equal(g.nodes.find((n) => n.id === "payments-api")!.criticality, "high");
});

test("mergeEdges: no self-loops; independent sources combine as 1-(1-a)(1-b)", () => {
  const ev = [{ source: "manifest" as const, ref: "x", detail: "y" }];
  const out = mergeEdges([
    { from: "a", to: "a", type: "api", source: "manifest", confidence: 0.9, evidence: ev },
    { from: "a", to: "b", type: "runtime", source: "pr-mention", confidence: 0.5, evidence: ev },
    { from: "a", to: "b", type: "library", source: "manifest", confidence: 0.8, evidence: ev },
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].type, out[0].source, out[0].confidence], ["library", "manifest", 0.9]);
});

// ------------------------------------------------------------- impact
test("analyzeImpact: downstream (direct + transitive), upstream, ranking and explanations", () => {
  const g = buildGraph(repos, pulls);
  const r = analyzeImpact(g, "ledger-core", { riskLevel: "High", tag: "v6.0.0" });
  assert.deepEqual(r.impacted.map((i) => [i.id, i.depth]), [["payments-api", 1], ["payouts-worker", 1], ["checkout-web", 2], ["mobile-bff", 2]]);
  const checkout = r.impacted.find((i) => i.id === "checkout-web")!;
  assert.deepEqual(checkout.path, ["ledger-core", "payments-api", "checkout-web"]);
  assert.match(checkout.explanation, /^Indirect: ledger-core → payments-api → checkout-web/);
  assert.ok(checkout.likelihood < r.impacted[0].likelihood);
  assert.deepEqual(r.upstream.map((u) => u.id), ["postgresql"]);
  assert.match(r.summary, /^If ledger-core v6\.0\.0 fails, 4 services are at risk: 2 directly and 2 indirectly/);
  assert.deepEqual(r.counts, { direct: 2, indirect: 2, high: r.impacted.filter((i) => i.level === "High").length, medium: r.impacted.filter((i) => i.level === "Medium").length, low: r.impacted.filter((i) => i.level === "Low").length });
  // view = upstream(1) + root + downstream, with no edges between upstream nodes
  assert.deepEqual(r.view.nodes.map((n) => n.id).sort(), ["checkout-web", "ledger-core", "mobile-bff", "payments-api", "payouts-worker", "postgresql"]);
});

test("analyzeImpact: release profile scales likelihood; cycles terminate; leaf services are contained", () => {
  assert.ok(releaseFactor({ breaking: true }).factor > releaseFactor({ riskLevel: "Low" }).factor);
  const hi = analyzeImpact(demoGraph, "payments-api", { breaking: true }).impacted[0].likelihood;
  const lo = analyzeImpact(demoGraph, "payments-api", { riskLevel: "Low" }).impacted[0].likelihood;
  assert.ok(hi > lo);
  const ev = [{ source: "catalog" as const, ref: "x", detail: "y" }];
  const cyc = { version: "1", origin: "github" as const, nodes: ["a", "b", "c"].map((id) => ({ id, label: id, kind: "service" as const, connected: true })), edges: [
    { from: "b", to: "a", type: "api" as const, source: "catalog" as const, confidence: 0.9, evidence: ev },
    { from: "c", to: "b", type: "api" as const, source: "catalog" as const, confidence: 0.9, evidence: ev },
    { from: "a", to: "c", type: "api" as const, source: "catalog" as const, confidence: 0.9, evidence: ev },
  ] };
  assert.deepEqual(analyzeImpact(cyc, "a").impacted.map((i) => i.id), ["b", "c"]);
  assert.match(analyzeImpact(demoGraph, "notifications").summary, /No services are known to depend on notifications/);
});

test("deterministic: same inputs give an identical graph and impact", () => {
  assert.deepEqual(buildGraph(repos, pulls), buildGraph([...repos].reverse(), [...pulls].reverse()));
  assert.deepEqual(analyzeImpact(demoGraph, "identity-svc", { riskLevel: "High" }), analyzeImpact(demoGraph, "identity-svc", { riskLevel: "High" }));
});

// ------------------------------------------------------------- end to end (DB + importer)
test("end to end: importer fetches manifests, loadGraph builds the graph, impact uses the stored assessment", async () => {
  const { getDb } = await import("../lib/db");
  const q = await import("../lib/db/queries");
  const { GitHubClient } = await import("../lib/server/github");
  const { importRepository } = await import("../lib/server/importer");
  const { loadGraph, profileFromAssessment } = await import("../lib/graph/server");

  const files: Record<string, Record<string, string>> = {
    "contoso/ledger-core": { "go.mod": "module github.com/contoso/ledger-core\n" },
    "contoso/payouts-worker": { "go.mod": "module github.com/contoso/payouts-worker\nrequire github.com/contoso/ledger-core v1.4.0\n", ".releaseiq.yml": "service: payouts-worker\naudience: Merchants\n" },
  };
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const c = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
    if (c) {
      const body = files[c[1]]?.[decodeURIComponent(c[2])];
      return body ? new Response(JSON.stringify({ type: "file", sha: "s", size: body.length, encoding: "base64", content: Buffer.from(body).toString("base64") })) : new Response("{}", { status: 404 });
    }
    if (url.pathname.endsWith("/releases")) return new Response(JSON.stringify([{ id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release of the ledger with schema migration.", draft: false, prerelease: false, target_commitish: "main", author: null, html_url: "#", created_at: "2026-11-01T10:00:00Z", published_at: "2026-11-03T10:00:00Z" }]));
    return new Response("[]");
  }) as typeof fetch;

  const db = getDb();
  const user = q.upsertUser(db, { id: 99, login: "g", name: null, email: null, avatar_url: "" });
  const mk = (id: number, name: string) => q.connectRepository(db, user.id, { id, name, full_name: `contoso/${name}`, owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "Go", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
  const ledger = mk(501, "ledger-core");
  const payouts = mk(502, "payouts-worker");
  const r1 = await importRepository(db, new GitHubClient("t"), ledger, { pulls: true, commits: true, releases: true });
  const r2 = await importRepository(db, new GitHubClient("t"), payouts, { pulls: true, commits: true, releases: false });
  assert.deepEqual(r1.manifests, ["go.mod"]);
  assert.deepEqual(r2.manifests, [".releaseiq.yml", "go.mod"]);

  const g = loadGraph(db, user.id);
  const edge = g.edges.find((e) => e.from === "payouts-worker" && e.to === "ledger-core")!;
  assert.equal(edge.source, "manifest");
  const releaseId = (db.prepare("SELECT id FROM releases WHERE repository_id = ?").get(ledger.id) as { id: number }).id;
  const profile = profileFromAssessment(db, ledger.id, releaseId)!;
  assert.equal(profile.tag, "v1.0.0");
  const impact = analyzeImpact(g, "ledger-core", profile);
  assert.deepEqual(impact.impacted.map((i) => i.id), ["payouts-worker"]);
  assert.equal(impact.impacted[0].audience, "Merchants");
  assert.equal(impact.origin, "github");

  // Re-import replaces manifests (a deleted file disappears)
  delete files["contoso/payouts-worker"][".releaseiq.yml"];
  await importRepository(db, new GitHubClient("t"), payouts, { pulls: false, commits: false, releases: false });
  assert.deepEqual(q.listManifests(db, user.id).filter((x) => x.repository_id === payouts.id).map((x) => x.path), ["go.mod"]);
});

test(".releasesteward.yml is read first; a repository with only the older .releaseiq.yml still works", () => {
  const both = m.parseManifests({ ".releaseiq.yml": "service: old-name\n", ".releasesteward.yml": "service: payments-api\ndependsOn:\n  - ledger-core: api\n" });
  assert.equal(both.serviceName, "payments-api");
  assert.deepEqual(both.declared.map((d) => d.file), [".releasesteward.yml"]);
  assert.equal(m.parseManifests({ ".releaseiq.yml": "service: legacy\n" }).serviceName, "legacy");
  assert.equal(m.configFileOf({ "package.json": "{}" }), null);
  assert.equal(m.MANIFEST_PATHS[0], ".releasesteward.yml");
});
