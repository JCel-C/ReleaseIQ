// GitHub App: app JWT, installation tokens (cached), adding an installation only when GitHub confirms the
// person can manage it, moving older repositories over, choosing the installation token per repository,
// installation webhooks, and the login without OAuth scopes. Simulated GitHub API. Run with: npm test
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://releaseiq.example.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
process.env.GITHUB_CLIENT_ID = "Iv1.testclient";
process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
process.env.GITHUB_APP_ID = "424242";
process.env.GITHUB_APP_SLUG = "releaseiq-test";
process.env.GITHUB_APP_PRIVATE_KEY = Buffer.from(pem).toString("base64"); // the one-line form used in Key Vault

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const app = await import("../lib/github/app");
const install = await import("../lib/github/install");
const live = await import("../lib/live/sync");
const hooks = await import("../lib/live/webhooks");
const { listAudit } = await import("../lib/governance/audit");

// ------------------------------------------------------------------ fake GitHub
const gh = {
  calls: [] as { method: string; path: string; auth: string }[],
  tokenIssues: 0,
  userInstallations: [{ id: 11, account: { login: "contoso", id: 900, type: "Organization" }, repository_selection: "selected", suspended_at: null }] as Record<string, unknown>[],
  userInstallationsStatus: 200,
  hooks: [{ id: 77, config: { url: "https://releaseiq.example.com/api/webhooks/github" }, events: ["push"], active: true }],
};
const repo = (owner: string, name: string, id: number) => ({
  id, name, full_name: `${owner}/${name}`, owner: { login: owner }, description: null, private: true, default_branch: "main", language: "TypeScript",
  html_url: `https://github.com/${owner}/${name}`, pushed_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", stargazers_count: 0, archived: false,
});

function checkJwt(auth: string) {
  const [head, body, sig] = auth.replace("Bearer ", "").split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey(publicKey.export({ type: "spki", format: "pem" })), Buffer.from(sig, "base64url")), "JWT is signed with the app's key");
  const claims = JSON.parse(Buffer.from(body, "base64url").toString());
  assert.equal(claims.iss, "424242");
  assert.ok(claims.exp - claims.iat <= 600, "GitHub allows at most 10 minutes");
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? "GET";
  const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "");
  const path = url.pathname;
  gh.calls.push({ method, path, auth });
  const ok = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  let m;
  if (method === "POST" && (m = path.match(/^\/app\/installations\/(\d+)\/access_tokens$/))) {
    checkJwt(auth);
    gh.tokenIssues++;
    return ok({ token: `ghs_inst_${m[1]}_${gh.tokenIssues}`, expires_at: new Date(Date.now() + 3600_000).toISOString() }, 201);
  }
  if (method === "DELETE" && path === "/app/installations/11") return (checkJwt(auth), ok(null, 204));
  if (method === "GET" && path === "/user/installations") {
    if (gh.userInstallationsStatus !== 200) return ok({ message: "You must authenticate with a GitHub App user token" }, gh.userInstallationsStatus);
    return ok({ total_count: gh.userInstallations.length, installations: gh.userInstallations });
  }
  if (method === "GET" && path === "/installation/repositories") return ok({ total_count: 2, repositories: [repo("contoso", "payments", 501), repo("contoso", "ledger", 502)] });
  if (method === "GET" && (m = path.match(/^\/repos\/([\w-]+)\/([\w-]+)$/))) return ok(repo(m[1], m[2], m[2] === "payments" ? 501 : m[2] === "legacy" ? 503 : 600));
  if (method === "GET" && /^\/repos\/[\w-]+\/[\w-]+\/(pulls|commits|releases)$/.test(path)) return ok([]);
  if (method === "GET" && /\/actions\/runs$/.test(path)) return ok({ workflow_runs: [] });
  if (method === "GET" && /\/deployments$/.test(path)) return ok([]);
  if (method === "GET" && /\/contents\//.test(path)) return ok({ message: "Not Found" }, 404);
  if (method === "GET" && path === "/repos/contoso/legacy/hooks") return ok(gh.hooks);
  if (method === "DELETE" && path === "/repos/contoso/legacy/hooks/77") return ok(null, 204);
  if (method === "GET" && /\/hooks$/.test(path)) return ok([]);
  if (method === "POST" && /\/hooks$/.test(path)) return ok({ id: 90, active: true, events: [], config: {} }, 201);
  return ok({ message: `unexpected ${method} ${path}` }, 404);
}) as typeof fetch;

const db = getDb();
const owner = q.upsertUser(db, { id: 7001, login: "olivia", name: "Olivia", email: null, avatar_url: "" });
q.saveGithubToken(db, owner.id, encrypt("ghu_olivia_user_token"), "bearer", "");
const viewer = { id: owner.id, login: owner.login };

test("app JWT and private key formats", () => {
  assert.ok(app.appConfig().configured);
  checkJwt(`Bearer ${app.appJwt(app.appConfig())}`);
  assert.doesNotThrow(() => app.parsePrivateKey(pem));
  assert.doesNotThrow(() => app.parsePrivateKey(pem.replace(/\n/g, "\\n")), "PEM with \\n escapes (one line)");
  assert.throws(() => app.parsePrivateKey("not a key"), /isn't a valid private key/);
  assert.equal(app.installUrl("abc"), "https://github.com/apps/releaseiq-test/installations/new?state=abc");
  assert.equal(app.manageUrl({ installation_id: 11, account_login: "contoso", account_type: "Organization" }), "https://github.com/organizations/contoso/settings/installations/11");
  assert.equal(app.manageUrl({ installation_id: 12, account_login: "olivia", account_type: "User" }), "https://github.com/settings/installations/12");
});

test("installation tokens are reused until shortly before they expire", async () => {
  app.clearInstallationTokens();
  const before = gh.tokenIssues;
  const t1 = await app.installationToken(55);
  const t2 = await app.installationToken(55);
  assert.equal(t1, t2);
  assert.equal(gh.tokenIssues, before + 1);
  const t3 = await app.installationToken(55, Date.now() + 56 * 60_000); // within 5 minutes of expiry
  assert.notEqual(t3, t1);
  assert.equal(gh.tokenIssues, before + 2);
});

test("an installation is added only when GitHub confirms the person can manage it", async () => {
  await assert.rejects(install.completeInstallation(db, viewer, 11, null), (e: unknown) => e instanceof install.InstallError && e.code === "relogin");
  await assert.rejects(install.completeInstallation(db, viewer, 99, await app.clientForUser(db, owner.id)), (e: unknown) => e instanceof install.InstallError && e.code === "not_yours", "someone else's installation id");
  gh.userInstallationsStatus = 403; // an older OAuth App token
  await assert.rejects(install.completeInstallation(db, viewer, 11, await app.clientForUser(db, owner.id)), (e: unknown) => e instanceof install.InstallError && e.code === "relogin");
  gh.userInstallationsStatus = 200;
  assert.equal(app.listInstallations(db, owner.id).length, 0, "nothing stored after a refusal");

  // A repository connected the old way, with a repository webhook
  const legacy = q.connectRepository(db, owner.id, repo("contoso", "legacy", 503) as never);
  hooks.saveWebhookStatus(db, legacy.id, { status: "active", hookId: 77, url: "https://releaseiq.example.com/api/webhooks/github" });
  const other = q.connectRepository(db, owner.id, repo("fabrikam", "web", 504) as never);

  const r = await install.completeInstallation(db, viewer, 11, await app.clientForUser(db, owner.id));
  assert.deepEqual(r.moved, ["contoso/legacy"]);
  assert.ok(gh.calls.some((c) => c.method === "DELETE" && c.path === "/repos/contoso/legacy/hooks/77"), "old repository webhook removed");
  assert.equal(hooks.webhookStatusFor(db, legacy.id)?.url, "GitHub App");
  assert.equal(hooks.webhookStatusFor(db, legacy.id)?.hook_id, null);
  const rows = app.listInstallations(db, owner.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].account_login, "contoso");
  assert.equal(rows[0].added_by, "olivia");
  assert.match(listAudit(db, { userId: owner.id, action: "github.app_installed" })[0].summary, /Added the Release Steward GitHub App on contoso \(selected repositories\); 1 connected repository now read through the app/);

  // Each repository is read with the installation on its owner, or else the person's token
  const a = await app.accessForRepo(db, { full_name: "contoso/legacy", user_id: owner.id });
  assert.equal(a?.via, "app");
  assert.equal(a?.installationId, 11);
  const b = await app.accessForRepo(db, { full_name: other.full_name, user_id: owner.id });
  assert.equal(b?.via, "user");
  assert.match(app.installHint(other.full_name), /Install the Release Steward GitHub App on fabrikam/);
});

test("syncing a repository uses the installation token and needs no repository webhook", async () => {
  const payments = q.connectRepository(db, owner.id, repo("contoso", "payments", 501) as never);
  gh.calls.length = 0;
  const s = await live.syncRepository(payments.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
  const reads = gh.calls.filter((c) => c.path.startsWith("/repos/contoso/payments"));
  assert.ok(reads.length > 0);
  assert.ok(reads.every((c) => c.auth.startsWith("Bearer ghs_inst_11_")), "every read uses the installation token");

  gh.calls.length = 0;
  const out = await live.ensureAllWebhooks(db, owner.id);
  assert.deepEqual(out.map((o) => o.repository), ["fabrikam/web"], "only the repository outside the app gets a repository webhook");
  assert.ok(!gh.calls.some((c) => c.path.startsWith("/repos/contoso/")));
});

test("installation webhooks: suspend, resume, repositories changed, uninstall", async () => {
  const { POST } = await import("../app/api/webhooks/github/route");
  const send = async (event: string, body: unknown) => {
    const raw = JSON.stringify(body);
    const res = await POST(new Request("https://releaseiq.example.com/api/webhooks/github", { method: "POST", body: raw, headers: { "x-github-event": event, "x-hub-signature-256": hooks.signPayload(raw) } }));
    return (await res.json()) as { workspaces?: number };
  };
  const inst = { id: 11, account: { login: "contoso", id: 900, type: "Organization" }, repository_selection: "selected", suspended_at: "2026-12-07T10:00:00Z" };
  assert.equal((await send("installation", { action: "suspend", installation: inst, sender: { login: "ciso" } })).workspaces, 1);
  assert.ok(app.listInstallations(db, owner.id)[0].suspended_at);
  assert.equal((await app.accessForRepo(db, { full_name: "contoso/payments", user_id: owner.id }))?.via, "user", "a suspended installation isn't used");
  await send("installation", { action: "unsuspend", installation: { ...inst, suspended_at: null }, sender: { login: "ciso" } });
  assert.equal(app.listInstallations(db, owner.id)[0].suspended_at, null);
  await send("installation_repositories", { action: "added", installation: inst, repository_selection: "all", repositories_added: [{ full_name: "contoso/ledger" }], repositories_removed: [], sender: { login: "ciso" } });
  assert.equal(app.listInstallations(db, owner.id)[0].repository_selection, "all");
  assert.equal((await send("installation", { action: "deleted", installation: { ...inst, id: 999 } })).workspaces, 0, "installations no workspace added are ignored");
  await send("installation", { action: "deleted", installation: inst, sender: { login: "ciso" } });
  assert.equal(app.listInstallations(db, owner.id).length, 0);
  assert.match(listAudit(db, { userId: owner.id, action: "github.app_deleted" })[0].summary, /ciso uninstalled the Release Steward GitHub App from contoso/);
});

test("forgetting an installation only affects this workspace", async () => {
  await install.completeInstallation(db, viewer, 11, await app.clientForUser(db, owner.id));
  assert.equal(install.forgetInstallation(db, viewer, 12345), false);
  assert.equal(install.forgetInstallation(db, viewer, 11), true);
  assert.equal(app.listInstallations(db, owner.id).length, 0);
  assert.ok(!gh.calls.some((c) => c.method === "DELETE" && c.path === "/app/installations/11"), "the app stays installed on GitHub");
});

test("login with the GitHub App asks for no OAuth scopes and shows the account picker", async () => {
  const { GET } = await import("../app/api/auth/github/login/route");
  const res = await GET(new Request("https://releaseiq.example.com/api/auth/github/login", { headers: { host: "releaseiq.example.com", "x-forwarded-for": "203.0.113.90" } }));
  const loc = new URL(res.headers.get("location")!);
  assert.equal(loc.searchParams.get("client_id"), "Iv1.testclient");
  assert.equal(loc.searchParams.get("scope"), null, "no broad repo scope");
  assert.equal(loc.searchParams.get("prompt"), "select_account");
});
