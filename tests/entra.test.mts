// Team members confirmed against Microsoft Entra ID: workspace settings, adding by work email
// (directory lookup), the welcome email (Microsoft Graph sendMail), Sign in with Microsoft
// (tenant + object id must match), re-checking and removal. Simulated Microsoft identity platform
// and Graph; in-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://releaseiq.contoso.test";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const TENANT = "11111111-2222-3333-4444-555555555555";
const OTHER_TENANT = "99999999-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const APP = "https://releaseiq.contoso.test";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}.sig`;

const people: Record<string, Record<string, unknown>> = {
  "thandi@contoso.com": { id: "oid-thandi", displayName: "Thandi Nkosi", mail: "thandi@contoso.com", userPrincipalName: "thandi@contoso.com", jobTitle: "Head of Security", department: "Risk", accountEnabled: true, userType: "Member" },
  "releasesteward@contoso.com": { id: "oid-mailbox", displayName: "Release Steward", mail: "releasesteward@contoso.com", userPrincipalName: "releasesteward@contoso.com", jobTitle: null, department: null, accountEnabled: true, userType: "Member" },
  "gone@contoso.com": { id: "oid-gone", displayName: "Old Account", mail: "gone@contoso.com", userPrincipalName: "gone@contoso.com", jobTitle: null, department: null, accountEnabled: false, userType: "Member" },
  "pieter.alias@contoso.onmicrosoft.com": { id: "oid-pieter", displayName: "Pieter Botha", mail: "pieter@contoso.com", userPrincipalName: "pieter.alias@contoso.onmicrosoft.com", jobTitle: "CAB chair", department: null, accountEnabled: true, userType: "Member" },
};
const sent: { from: string; to: string; subject: string; html: string; auth: string | null }[] = [];
const calls: { url: string; auth: string | null; body: string }[] = [];
let secretOk = true;
let mailFails = false;
let nextIdToken: Record<string, unknown> = {};

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const ok = (body: unknown, status = 200) => new Response(body === null ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const auth = new Headers(init?.headers).get("authorization");
  const body = String(init?.body ?? "");
  calls.push({ url: url.href, auth, body });
  if (url.host === "login.microsoftonline.com") {
    const form = new URLSearchParams(body);
    const tenantInPath = decodeURIComponent(url.pathname.split("/")[1]);
    if (![TENANT, "contoso.com"].includes(tenantInPath)) return ok({ error: "invalid_request", error_description: "AADSTS90002: Tenant 'x' not found." }, 400);
    if (form.get("client_secret") !== "s3cret-value" || !secretOk) return ok({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." }, 401);
    if (form.get("grant_type") === "client_credentials") return ok({ access_token: jwt({ tid: TENANT, roles: ["User.Read.All", "Mail.Send"] }), token_type: "Bearer" });
    if (form.get("grant_type") === "authorization_code") {
      assert.equal(form.get("redirect_uri"), `${APP}/api/auth/microsoft/callback`);
      return form.get("code") === "good-code" ? ok({ id_token: jwt(nextIdToken), access_token: "x" }) : ok({ error: "invalid_grant", error_description: "AADSTS70008: The code has expired." }, 400);
    }
  }
  if (url.host === "graph.microsoft.com") {
    if (!auth?.startsWith("Bearer ")) return ok({ error: { code: "InvalidAuthenticationToken" } }, 401);
    const send = url.pathname.match(/^\/v1\.0\/users\/([^/]+)\/sendMail$/);
    if (send) {
      if (mailFails) return ok({ error: { code: "ErrorAccessDenied", message: "Access is denied." } }, 403);
      const m = JSON.parse(body).message;
      sent.push({ from: decodeURIComponent(send[1]), to: m.toRecipients[0].emailAddress.address, subject: m.subject, html: m.body.content, auth });
      return ok(null, 202);
    }
    const one = url.pathname.match(/^\/v1\.0\/users\/([^/]+)$/);
    if (one) {
      const key = decodeURIComponent(one[1]).toLowerCase();
      const p = people[key] ?? Object.values(people).find((x) => x.id === key);
      return p ? ok(p) : ok({ error: { code: "Request_ResourceNotFound", message: "not found" } }, 404);
    }
    if (url.pathname === "/v1.0/users") {
      const f = url.searchParams.get("$filter") ?? "";
      const e = f.match(/mail eq '([^']+)'/)?.[1]?.toLowerCase();
      return ok({ value: Object.values(people).filter((p) => String(p.mail).toLowerCase() === e) });
    }
  }
  return ok({ message: "Not Found" }, 404);
}) as typeof fetch;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const entra = await import("../lib/entra/store");
const { welcomeEmail, ROLE_DUTIES } = await import("../lib/entra/welcome");
const team = await import("../lib/team");
const { listAudit } = await import("../lib/governance/audit");

const db = getDb();
const owner = q.upsertUser(db, { id: 9001, login: "jcel", name: "Nodes & Notions", email: null, avatar_url: "" });
const otherOwner = q.upsertUser(db, { id: 9002, login: "eve", name: null, email: null, avatar_url: "" });

// ------------------------------------------------------------------ the email itself (pure)
test("the welcome email names the role, explains what it approves and what Release Steward is, and links to sign-in", () => {
  const m = welcomeEmail({ name: "Thandi Nkosi", email: "thandi@contoso.com", roles: ["Security", "Change Advisory Board"], admin: false, workspace: "Nodes & Notions", addedBy: "jcel", signInUrl: `${APP}/api/auth/microsoft/start?ws=1&email=thandi%40contoso.com`, appUrl: APP });
  assert.equal(m.subject, "You've been added to Release Steward as Security and Change Advisory Board");
  assert.match(m.html, /Hi Thandi,/);
  assert.match(m.html, /Nodes &amp; Notions/, "escaped");
  assert.ok(m.html.includes(ROLE_DUTIES.Security) && m.html.includes(ROLE_DUTIES["Change Advisory Board"]));
  assert.match(m.html, /What is Release Steward\?/);
  assert.match(m.html, /scores the risk of every pull request and release/);
  assert.ok(m.html.includes(`href="${APP}/api/auth/microsoft/start?ws=1&amp;email=thandi%40contoso.com"`));
  assert.match(m.text, /Your role: Security and Change Advisory Board\./);
  const adm = welcomeEmail({ name: null, email: "a@b.co", roles: [], admin: true, workspace: "W", addedBy: "x", signInUrl: "#", appUrl: APP });
  assert.equal(adm.subject, "You've been added to Release Steward as team member (workspace admin)");
  assert.match(adm.html, /Hi there,/);
  assert.match(adm.html, /connect repositories, change release policies and manage the team/);
});

// ------------------------------------------------------------------ settings
test("adding by work email needs Microsoft Entra set up first", async () => {
  await assert.rejects(entra.addEntraMember(db, owner.id, "jcel", { email: "thandi@contoso.com", roles: ["Security"] }, APP), /Set up Microsoft Entra ID/);
});

test("Entra settings are validated; the client secret is encrypted, never returned or audited", () => {
  assert.throws(() => entra.saveEntraSettings(db, owner.id, "jcel", { tenant: "not a tenant", clientId: CLIENT, secret: "x", sender: "releasesteward@contoso.com" }), /tenant/);
  assert.throws(() => entra.saveEntraSettings(db, owner.id, "jcel", { tenant: "contoso.com", clientId: "nope", secret: "x", sender: "releasesteward@contoso.com" }), /client\) ID/);
  assert.throws(() => entra.saveEntraSettings(db, owner.id, "jcel", { tenant: "contoso.com", clientId: CLIENT, secret: "x", sender: "nobody" }), /mailbox/);
  assert.throws(() => entra.saveEntraSettings(db, owner.id, "jcel", { tenant: "contoso.com", clientId: CLIENT, sender: "releasesteward@contoso.com" }), /client secret/);
  const s = entra.saveEntraSettings(db, owner.id, "jcel", { tenant: "Contoso.com", clientId: CLIENT.toUpperCase(), secret: "s3cret-value", sender: "ReleaseSteward@Contoso.com" });
  assert.deepEqual([s.tenant, s.clientId, s.sender, s.tenantId], ["contoso.com", CLIENT, "releasesteward@contoso.com", null]);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM entra_settings").all()), /s3cret-value/);
  assert.doesNotMatch(JSON.stringify(entra.getEntraSettings(db, owner.id)), /s3cret|secret_enc/);
  assert.doesNotMatch(JSON.stringify(listAudit(db, { userId: owner.id, action: "settings.entra" })), /s3cret-value/);
  assert.equal(entra.getEntraSettings(db, otherOwner.id), null, "per workspace");
});

test("test connection: app-only token, learns the tenant ID, checks the sender mailbox, can send a test email", async () => {
  const t = await entra.testEntra(db, owner.id, "jcel@contoso.com");
  assert.equal(t.ok, true, t.detail);
  assert.match(t.detail, new RegExp(`tenant ${TENANT}.*Sender: Release Steward.*Test email sent to jcel@contoso.com`));
  assert.equal(entra.getEntraSettings(db, owner.id)!.tenantId, TENANT);
  assert.deepEqual([sent[0].from, sent[0].to], ["releasesteward@contoso.com", "jcel@contoso.com"]);
  secretOk = false;
  const bad = await entra.testEntra(db, owner.id);
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /client secret is wrong or has expired/);
  assert.match(entra.getEntraSettings(db, owner.id)!.lastError!, /client secret/);
  secretOk = true;
  sent.length = 0;
});

// ------------------------------------------------------------------ adding people
test("someone who isn't in the directory, or is disabled, isn't added", async () => {
  await assert.rejects(entra.addEntraMember(db, owner.id, "jcel", { email: "nobody@contoso.com", roles: ["Security"] }, APP), (e: Error & { status?: number }) => /isn't in your Microsoft Entra directory/.test(e.message) && e.status === 404);
  await assert.rejects(entra.addEntraMember(db, owner.id, "jcel", { email: "gone@contoso.com", roles: [] }, APP), /disabled in Microsoft Entra/);
  await assert.rejects(entra.addEntraMember(db, owner.id, "jcel", { email: "not-an-email", roles: [] }, APP), /work email/);
  await assert.rejects(entra.addEntraMember(db, owner.id, "jcel", { email: "thandi@contoso.com", roles: ["Janitor"] }, APP), /Unknown role/);
  assert.equal(team.listTeam(db, owner.id).length, 1, "only the owner");
  assert.equal(sent.length, 0);
});

test("adding by work email confirms the person in Entra and emails them their role", async () => {
  const r = await entra.addEntraMember(db, owner.id, "jcel", { email: " Thandi@Contoso.com ", roles: ["Security", "Change Advisory Board"] }, APP);
  assert.equal(r.welcome.sent, true, r.welcome.error ?? "");
  const m = r.member;
  assert.equal(m.login, "thandi@contoso.com");
  assert.deepEqual(m.roles, ["Security", "Change Advisory Board"]);
  assert.equal(m.joined, false);
  assert.deepEqual([m.entra!.displayName, m.entra!.jobTitle, m.entra!.enabled, m.entra!.guest], ["Thandi Nkosi", "Head of Security", true, false]);
  assert.ok(m.entra!.welcomeSentAt);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].from, sent[0].to], ["releasesteward@contoso.com", "thandi@contoso.com"]);
  assert.equal(sent[0].subject, "You've been added to Release Steward as Security and Change Advisory Board");
  assert.match(sent[0].html, /Head|Thandi/);
  assert.ok(sent[0].html.includes(`${APP}/api/auth/microsoft/start?ws=${owner.id}&amp;email=thandi%40contoso.com`));
  const added = listAudit(db, { userId: owner.id, action: "team.member_added" })[0];
  assert.match(added.summary, /Added Thandi Nkosi \(thandi@contoso\.com\).*confirmed in Microsoft Entra as Head of Security/);
  assert.ok(listAudit(db, { userId: owner.id, action: "team.welcome_sent" }).length === 1);
  await assert.rejects(entra.addEntraMember(db, owner.id, "jcel", { email: "thandi@contoso.com", roles: [] }, APP), /already on the team/);
});

test("an alias resolves to the person's primary email; a failed email is recorded and can be resent", async () => {
  mailFails = true;
  const r = await entra.addEntraMember(db, owner.id, "jcel", { email: "pieter.alias@contoso.onmicrosoft.com", roles: ["Change Advisory Board"], admin: true }, APP);
  assert.equal(r.member.login, "pieter@contoso.com");
  assert.equal(r.welcome.sent, false);
  assert.match(r.welcome.error!, /refused to send email as releaseiq@contoso\.com \(Mail\.Send\)|Mail\.Send/);
  assert.match(r.member.entra!.welcomeError!, /Mail\.Send/);
  assert.ok(listAudit(db, { userId: owner.id, action: "team.welcome_failed" }).length === 1);
  mailFails = false;
  const again = await entra.resendWelcome(db, owner.id, "jcel", r.member.id, APP);
  assert.equal(again.sent, true);
  assert.equal(sent.at(-1)!.subject, "You've been added to Release Steward as Change Advisory Board (workspace admin)");
  assert.equal(team.listTeam(db, owner.id).find((x) => x.id === r.member.id)!.entra!.welcomeError, null);
});

// ------------------------------------------------------------------ Sign in with Microsoft
const thandiId = () => team.listTeam(db, owner.id).find((m) => m.login === "thandi@contoso.com")!.id;
const begin = (email = "thandi@contoso.com") => {
  const r = entra.beginMicrosoftSignIn(db, { email, ws: owner.id }, APP, Date.parse("2026-12-02T10:00:00Z"));
  const u = new URL(r.url);
  return { u, cookie: r.cookie, state: u.searchParams.get("state")!, nonce: u.searchParams.get("nonce")! };
};
const claims = (nonce: string, o: Record<string, unknown> = {}) => ({ aud: CLIENT, iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, tid: TENANT, oid: "oid-thandi", nonce, name: "Thandi Nkosi", preferred_username: "thandi@contoso.com", exp: Date.parse("2026-12-02T11:00:00Z") / 1000, ...o });
const now = Date.parse("2026-12-02T10:01:00Z");

test("sign-in starts at the workspace's own tenant and app, with the email as a hint", () => {
  assert.throws(() => entra.beginMicrosoftSignIn(db, { email: "stranger@contoso.com" }, APP), /No Release Steward team has added stranger@contoso\.com/);
  const { u, cookie } = begin();
  assert.equal(u.origin + u.pathname, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
  assert.equal(u.searchParams.get("client_id"), CLIENT);
  assert.equal(u.searchParams.get("redirect_uri"), `${APP}/api/auth/microsoft/callback`);
  assert.equal(u.searchParams.get("login_hint"), "thandi@contoso.com");
  assert.equal(u.searchParams.get("scope"), "openid profile email");
  assert.doesNotMatch(cookie, /thandi|nonce/, "the state cookie is encrypted");
});

test("sign-in is refused unless it's the same Entra account, from the same tenant, for this browser", async () => {
  const b = begin();
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: "forged", cookie: b.cookie }, APP, now), /expired/);
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: undefined }, APP, now), /expired/);
  nextIdToken = claims(b.nonce, { tid: OTHER_TENANT, iss: `https://login.microsoftonline.com/${OTHER_TENANT}/v2.0` });
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, now), /different organisation/);
  nextIdToken = claims(b.nonce, { oid: "oid-someone-else", preferred_username: "mallory@contoso.com" });
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, now), /mallory@contoso\.com isn't on this Release Steward team/);
  nextIdToken = claims("other-nonce");
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, now), /didn't match this browser/);
  nextIdToken = claims(b.nonce, { aud: "another-app" });
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, now), /different application/);
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, Date.parse("2026-12-02T10:30:00Z")), /expired/);
  assert.ok(listAudit(db, { userId: owner.id, action: "auth.signin_refused" }).length >= 4);
  assert.equal(team.listTeam(db, owner.id).find((m) => m.login === "thandi@contoso.com")!.joined, false);
});

test("the right account signs in, lands in the workspace with their roles, and keeps the same user next time", async () => {
  const b = begin();
  nextIdToken = claims(b.nonce);
  const r = await entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, now);
  assert.equal(r.ownerId, owner.id);
  assert.equal(r.providerMfa, false, "no amr claim: Release Steward asks for an authenticator code");
  const person = db.prepare("SELECT id, github_id, login, name, email, avatar_url FROM users WHERE id = ?").get(r.userId) as unknown as import("../lib/db/queries").UserRow;
  assert.ok(person.github_id < 0, "no GitHub account");
  assert.equal(person.login, "thandi@contoso.com");
  const v = team.resolveViewer(db, person);
  assert.deepEqual([v.id, v.personId, v.admin, v.isOwner], [owner.id, r.userId, false, false]);
  assert.deepEqual(v.roles, ["Security", "Change Advisory Board"]);
  const m = team.listTeam(db, owner.id).find((x) => x.login === "thandi@contoso.com")!;
  assert.equal(m.joined, true);
  assert.ok(m.entra!.signedInAt);
  const b2 = begin("THANDI@contoso.com");
  nextIdToken = claims(b2.nonce);
  nextIdToken = claims(b2.nonce, { amr: ["pwd", "mfa"] });
  const again = await entra.completeMicrosoftSignIn(db, { code: "good-code", state: b2.state, cookie: b2.cookie }, APP, now);
  assert.equal(again.userId, r.userId);
  assert.equal(again.providerMfa, true, "Microsoft says MFA was done: no extra step");
  assert.match(listAudit(db, { userId: owner.id, action: "auth.signin" })[0].summary, /Thandi Nkosi signed in with Microsoft/);
});

test("a GitHub account can't claim an email-based membership", () => {
  const gh = q.upsertUser(db, { id: 5555, login: "thandi", name: null, email: "thandi@contoso.com", avatar_url: "" });
  const v = team.resolveViewer(db, gh);
  assert.equal(v.id, gh.id, "own empty workspace, not the owner's");
});

test("checking again finds a disabled account: their sessions end and they lose the workspace", async () => {
  const userId = (db.prepare("SELECT user_id FROM team_members WHERE id = ?").get(thandiId()) as { user_id: number }).user_id;
  q.createSession(db, "sess-thandi", userId, new Date(Date.now() + 86400_000));
  people["thandi@contoso.com"].accountEnabled = false;
  const m = await entra.verifyMember(db, owner.id, "jcel", thandiId());
  assert.equal(m.entra!.enabled, false);
  assert.equal(q.getSessionUser(db, "sess-thandi"), undefined);
  const person = db.prepare("SELECT id, github_id, login, name, email, avatar_url FROM users WHERE id = ?").get(userId) as unknown as import("../lib/db/queries").UserRow;
  const v = team.resolveViewer(db, person);
  assert.deepEqual([v.id === owner.id, v.roles.length, v.admin], [false, 0, false]);
  const b = begin();
  nextIdToken = claims(b.nonce);
  await assert.rejects(entra.completeMicrosoftSignIn(db, { code: "good-code", state: b.state, cookie: b.cookie }, APP, now), /disabled/);
  people["thandi@contoso.com"].accountEnabled = true;
  await entra.verifyMember(db, owner.id, "jcel", thandiId());
});

test("removing a Microsoft member ends their sessions straight away", () => {
  const userId = (db.prepare("SELECT user_id FROM team_members WHERE id = ?").get(thandiId()) as { user_id: number }).user_id;
  q.createSession(db, "sess-thandi-2", userId, new Date(Date.now() + 86400_000));
  team.removeMember(db, owner.id, "jcel", thandiId());
  assert.equal(q.getSessionUser(db, "sess-thandi-2"), undefined);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM member_entra").get() as { n: number }).n, 1, "only Pieter left");
});

test("GitHub-username members still work as before", () => {
  const m = team.addMember(db, owner.id, "jcel", { login: "octocat", roles: ["Engineering lead"] });
  assert.equal(m.entra, null);
  const gh = q.upsertUser(db, { id: 6666, login: "octocat", name: null, email: null, avatar_url: "" });
  assert.equal(team.resolveViewer(db, gh).id, owner.id);
});
