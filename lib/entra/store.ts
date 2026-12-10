import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { decrypt, encrypt, randomToken } from "../server/crypto";
import { listTeam, memberLimit, TeamError, validRoles, type TeamMember } from "../team";
import { appToken, authorizeUrl, EntraError, findUser, LOGIN, redeemCode, sendMail, type AppCreds } from "./graph";
import { welcomeEmail } from "./welcome";

/**
 * Microsoft Entra ID for a workspace: settings (app registration, sender mailbox), adding people by
 * work email after a directory check, the welcome email, and Sign in with Microsoft.
 */

export interface EntraSettingsView {
  tenant: string;
  tenantId: string | null;
  clientId: string;
  sender: string;
  lastTestAt: string | null;
  lastError: string | null;
  updatedBy: string;
  updatedAt: string;
}

interface SettingsRow {
  owner_user_id: number;
  tenant: string;
  tenant_id: string | null;
  client_id: string;
  secret_enc: string;
  sender: string;
  last_test_at: string | null;
  last_error: string | null;
  updated_by: string;
  updated_at: string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,}$/i;
export const EMAIL = /^[^\s@<>()"',;:]+@([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,}$/i;

const row = (db: DatabaseSync, ownerId: number) => db.prepare(`SELECT * FROM entra_settings WHERE owner_user_id = ?`).get(ownerId) as unknown as SettingsRow | undefined;
const creds = (r: SettingsRow): AppCreds => ({ tenant: r.tenant_id ?? r.tenant, clientId: r.client_id, clientSecret: decrypt(r.secret_enc) });

export function getEntraSettings(db: DatabaseSync, ownerId: number): EntraSettingsView | null {
  const r = row(db, ownerId);
  return r ? { tenant: r.tenant, tenantId: r.tenant_id, clientId: r.client_id, sender: r.sender, lastTestAt: r.last_test_at, lastError: r.last_error, updatedBy: r.updated_by, updatedAt: r.updated_at } : null;
}

export function saveEntraSettings(db: DatabaseSync, ownerId: number, actor: string, input: Record<string, unknown>): EntraSettingsView {
  const existing = row(db, ownerId);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const tenant = str(input.tenant).toLowerCase();
  const clientId = str(input.clientId).toLowerCase();
  const sender = str(input.sender).toLowerCase();
  const secret = str(input.secret);
  if (!GUID.test(tenant) && !DOMAIN.test(tenant)) throw new TeamError("Enter the directory (tenant) ID, or your primary domain such as contoso.com");
  if (!GUID.test(clientId)) throw new TeamError("Enter the application (client) ID from the app registration");
  if (!EMAIL.test(sender)) throw new TeamError("Enter the mailbox the welcome email is sent from, such as releasesteward@contoso.com");
  if (!secret && !existing) throw new TeamError("Enter a client secret for the app registration");
  const sameApp = existing && existing.tenant === tenant && existing.client_id === clientId;
  db.prepare(
    `INSERT INTO entra_settings (owner_user_id, tenant, tenant_id, client_id, secret_enc, sender, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_user_id) DO UPDATE SET tenant = excluded.tenant, tenant_id = excluded.tenant_id, client_id = excluded.client_id, secret_enc = excluded.secret_enc,
       sender = excluded.sender, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL`,
  ).run(ownerId, tenant, sameApp ? existing.tenant_id : GUID.test(tenant) ? tenant : null, clientId, secret ? encrypt(secret) : existing!.secret_enc, sender, actor);
  audit(db, { userId: ownerId, actor, action: existing ? "settings.entra_updated" : "settings.entra_added", subject: "Microsoft Entra ID", summary: `${existing ? "Updated" : "Connected"} Microsoft Entra ID (tenant ${tenant}, sender ${sender})${secret && existing ? ", new client secret" : ""}`, details: { tenant, clientId, sender, secretChanged: Boolean(secret) } });
  publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title: "Microsoft Entra ID settings saved", href: "/team" });
  return getEntraSettings(db, ownerId)!;
}

export function removeEntraSettings(db: DatabaseSync, ownerId: number, actor: string): void {
  if (!row(db, ownerId)) throw new TeamError("Microsoft Entra ID isn't set up", 404);
  db.prepare(`DELETE FROM entra_settings WHERE owner_user_id = ?`).run(ownerId);
  audit(db, { userId: ownerId, actor, action: "settings.entra_removed", subject: "Microsoft Entra ID", summary: "Disconnected Microsoft Entra ID. Members added by work email can't sign in until it's set up again." });
  publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title: "Microsoft Entra ID disconnected", href: "/team" });
}

/** Token for the workspace's app registration; remembers the tenant GUID. */
async function tokenFor(db: DatabaseSync, r: SettingsRow): Promise<string> {
  try {
    const t = await appToken(creds(r));
    db.prepare(`UPDATE entra_settings SET tenant_id = ?, last_error = NULL WHERE owner_user_id = ?`).run(t.tenantId || r.tenant_id, r.owner_user_id);
    r.tenant_id = t.tenantId || r.tenant_id;
    return t.token;
  } catch (e) {
    db.prepare(`UPDATE entra_settings SET last_error = ? WHERE owner_user_id = ?`).run(e instanceof Error ? e.message : String(e), r.owner_user_id);
    throw e;
  }
}

function requireSettings(db: DatabaseSync, ownerId: number): SettingsRow {
  const r = row(db, ownerId);
  if (!r) throw new TeamError("Set up Microsoft Entra ID on this page first, so Release Steward can look people up and email them.", 409);
  return r;
}

/** Check the app registration: get a token and look up the sender mailbox. Optionally send a test email. */
export async function testEntra(db: DatabaseSync, ownerId: number, sendTestTo?: string): Promise<{ ok: boolean; detail: string }> {
  const r = requireSettings(db, ownerId);
  try {
    const token = await tokenFor(db, r);
    const sender = await findUser(token, r.sender);
    if (!sender) throw new EntraError(`Connected, but the sender mailbox ${r.sender} isn't in the directory.`, 400);
    let detail = `Connected to tenant ${r.tenant_id}. Sender: ${sender.displayName ?? r.sender}.`;
    if (sendTestTo) {
      if (!EMAIL.test(sendTestTo)) throw new TeamError("Enter a valid email address for the test");
      await sendMail(token, r.sender, { to: sendTestTo, subject: "Release Steward test email", html: `<p style="font-family:Segoe UI,Arial,sans-serif">This is a test from Release Steward. Welcome emails to new team members will come from <strong>${r.sender}</strong>.</p>` });
      detail += ` Test email sent to ${sendTestTo}.`;
    }
    db.prepare(`UPDATE entra_settings SET last_test_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL WHERE owner_user_id = ?`).run(ownerId);
    return { ok: true, detail };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    db.prepare(`UPDATE entra_settings SET last_error = ? WHERE owner_user_id = ?`).run(detail, ownerId);
    return { ok: false, detail };
  }
}

// ------------------------------------------------------------------ members

export interface AddResult {
  member: TeamMember;
  welcome: { sent: boolean; error: string | null };
}

const workspaceName = (db: DatabaseSync, ownerId: number) => {
  const o = db.prepare(`SELECT login, name FROM users WHERE id = ?`).get(ownerId) as unknown as { login: string; name: string | null } | undefined;
  return o?.name || o?.login || "your organisation";
};
export const signInUrl = (appUrl: string, ownerId: number, email: string) => `${appUrl}/api/auth/microsoft/start?ws=${ownerId}&email=${encodeURIComponent(email)}`;

/** Add a person by work email: confirm them in the workspace's Entra directory, then send the welcome email. */
export async function addEntraMember(db: DatabaseSync, ownerId: number, actor: string, input: { email?: unknown; roles?: unknown; admin?: unknown }, appUrl: string): Promise<AddResult> {
  const typed = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!EMAIL.test(typed)) throw new TeamError("Enter the person's work email address");
  const roles = validRoles(input.roles ?? []);
  const admin = input.admin === true;
  memberLimit(db, ownerId);
  const s = requireSettings(db, ownerId);
  const token = await tokenFor(db, s);
  const u = await findUser(token, typed);
  if (!u) throw new TeamError(`${typed} isn't in your Microsoft Entra directory. Check the spelling, or ask your IT team whether the account exists.`, 404);
  if (!u.accountEnabled) throw new TeamError(`${u.displayName ?? typed}'s account is disabled in Microsoft Entra, so they can't be added.`, 409);
  const email = (u.mail ?? u.userPrincipalName ?? typed).toLowerCase();
  const dup = db.prepare(`SELECT t.login FROM team_members t LEFT JOIN member_entra m ON m.member_id = t.id WHERE t.owner_user_id = ? AND (t.login = ? OR t.login = ? OR (m.tenant_id = ? AND m.object_id = ?))`).get(ownerId, email, typed, s.tenant_id, u.id) as unknown as { login: string } | undefined;
  if (dup) throw new TeamError(`${u.displayName ?? email} is already on the team`, 409);

  const res = db.prepare(`INSERT INTO team_members (owner_user_id, login, roles, is_admin, user_id, added_by) VALUES (?, ?, ?, ?, NULL, ?)`).run(ownerId, email, JSON.stringify(roles), admin ? 1 : 0, actor);
  const memberId = Number(res.lastInsertRowid);
  db.prepare(
    `INSERT INTO member_entra (member_id, tenant_id, object_id, email, upn, display_name, job_title, department, user_type, account_enabled, verified_at) VALUES (?,?,?,?,?,?,?,?,?,1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
  ).run(memberId, s.tenant_id ?? "", u.id, email, u.userPrincipalName, u.displayName, u.jobTitle, u.department, u.userType);
  audit(db, {
    userId: ownerId,
    actor,
    action: "team.member_added",
    subject: email,
    summary: `Added ${u.displayName ?? email} (${email}) to the team${roles.length ? ` as ${roles.join(", ")}` : " (no roles yet)"}${admin ? ", admin" : ""}; confirmed in Microsoft Entra${u.jobTitle ? ` as ${u.jobTitle}` : ""}`,
    details: { email, roles, admin, entra: { tenantId: s.tenant_id, objectId: u.id, upn: u.userPrincipalName, displayName: u.displayName, jobTitle: u.jobTitle, department: u.department, userType: u.userType } },
  });
  const welcome = await deliverWelcome(db, ownerId, actor, memberId, appUrl, token);
  publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title: `${u.displayName ?? email} added to the team`, href: "/team" });
  return { member: listTeam(db, ownerId).find((m) => m.id === memberId)!, welcome };
}

async function deliverWelcome(db: DatabaseSync, ownerId: number, actor: string, memberId: number, appUrl: string, token?: string): Promise<{ sent: boolean; error: string | null }> {
  const s = requireSettings(db, ownerId);
  const m = db.prepare(`SELECT t.roles, t.is_admin, e.email, e.display_name FROM team_members t JOIN member_entra e ON e.member_id = t.id WHERE t.id = ? AND t.owner_user_id = ?`).get(memberId, ownerId) as unknown as { roles: string; is_admin: number; email: string; display_name: string | null } | undefined;
  if (!m) throw new TeamError("Only members added by work email get a welcome email", 404);
  const roles = (JSON.parse(m.roles) as string[]) ?? [];
  const mail = welcomeEmail({ name: m.display_name, email: m.email, roles, admin: Boolean(m.is_admin), workspace: workspaceName(db, ownerId), addedBy: actor, signInUrl: signInUrl(appUrl, ownerId, m.email), appUrl });
  try {
    await sendMail(token ?? (await tokenFor(db, s)), s.sender, { to: m.email, subject: mail.subject, html: mail.html });
    db.prepare(`UPDATE member_entra SET welcome_sent_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), welcome_error = NULL WHERE member_id = ?`).run(memberId);
    audit(db, { userId: ownerId, actor, action: "team.welcome_sent", subject: m.email, summary: `Welcome email sent to ${m.email} from ${s.sender}: "${mail.subject}"`, details: { to: m.email, from: s.sender, subject: mail.subject } });
    return { sent: true, error: null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    db.prepare(`UPDATE member_entra SET welcome_error = ? WHERE member_id = ?`).run(error, memberId);
    audit(db, { userId: ownerId, actor, action: "team.welcome_failed", subject: m.email, summary: `Welcome email to ${m.email} failed: ${error}`, details: { to: m.email, from: s.sender, error } });
    return { sent: false, error };
  }
}

export async function resendWelcome(db: DatabaseSync, ownerId: number, actor: string, memberId: number, appUrl: string) {
  const r = await deliverWelcome(db, ownerId, actor, memberId, appUrl);
  publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title: r.sent ? "Welcome email sent" : "Welcome email failed", href: "/team" });
  return r;
}

/** Look the member up again: name, job title, and whether the account is still enabled. */
export async function verifyMember(db: DatabaseSync, ownerId: number, actor: string, memberId: number): Promise<TeamMember> {
  const s = requireSettings(db, ownerId);
  const m = db.prepare(`SELECT e.* FROM member_entra e JOIN team_members t ON t.id = e.member_id WHERE e.member_id = ? AND t.owner_user_id = ?`).get(memberId, ownerId) as unknown as { object_id: string; email: string; account_enabled: number } | undefined;
  if (!m) throw new TeamError("Only members added by work email can be checked against Microsoft Entra", 404);
  const token = await tokenFor(db, s);
  const u = await findUser(token, m.object_id);
  const enabled = Boolean(u?.accountEnabled);
  db.prepare(`UPDATE member_entra SET display_name = COALESCE(?, display_name), job_title = ?, department = ?, account_enabled = ?, verified_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE member_id = ?`).run(u?.displayName ?? null, u?.jobTitle ?? null, u?.department ?? null, enabled ? 1 : 0, memberId);
  audit(db, { userId: ownerId, actor, action: "team.member_verified", subject: m.email, summary: !u ? `${m.email} is no longer in Microsoft Entra` : enabled ? `${m.email} confirmed in Microsoft Entra${u.jobTitle ? ` (${u.jobTitle})` : ""}` : `${m.email} is disabled in Microsoft Entra`, details: { found: Boolean(u), enabled } });
  if (!enabled) db.prepare(`DELETE FROM sessions WHERE user_id = (SELECT user_id FROM team_members WHERE id = ?)`).run(memberId);
  publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title: `${m.email} checked in Microsoft Entra`, href: "/team" });
  return listTeam(db, ownerId).find((x) => x.id === memberId)!;
}

// ------------------------------------------------------------------ Sign in with Microsoft

export interface SignInState {
  state: string;
  nonce: string;
  ownerId: number;
  email: string;
  expires: number;
}

export const msRedirectUri = (appUrl: string) => `${appUrl}/api/auth/microsoft/callback`;

/** Which workspace's Entra settings to sign this email in with, and where to send the browser. */
export function beginMicrosoftSignIn(db: DatabaseSync, input: { email: string; ws?: number | null }, appUrl: string, now = Date.now()): { url: string; cookie: string } {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new TeamError("Enter your work email address");
  const rows = db
    .prepare(`SELECT t.owner_user_id FROM member_entra e JOIN team_members t ON t.id = e.member_id JOIN entra_settings s ON s.owner_user_id = t.owner_user_id WHERE (e.email = ? OR lower(e.upn) = ?) ORDER BY (t.owner_user_id = ?) DESC, t.id`)
    .all(email, email, input.ws ?? 0) as unknown as { owner_user_id: number }[];
  if (!rows.length) throw new TeamError(`No Release Steward team has added ${email} yet. Ask your Release Steward admin to add you on the Team page.`, 404);
  const s = row(db, rows[0].owner_user_id)!;
  const st: SignInState = { state: randomToken(), nonce: randomToken(), ownerId: s.owner_user_id, email, expires: now + 10 * 60_000 };
  return { url: authorizeUrl({ tenant: s.tenant_id ?? s.tenant, clientId: s.client_id }, { redirectUri: msRedirectUri(appUrl), state: st.state, nonce: st.nonce, loginHint: email }), cookie: encrypt(JSON.stringify(st)) };
}

/**
 * Finish sign-in: redeem the code, check the id_token was issued by the workspace's tenant for its
 * app, for this sign-in (nonce), and belongs to the Entra account confirmed when the person was
 * added (tenant + object id). Returns the Release Steward user to start a session for.
 */
export async function completeMicrosoftSignIn(db: DatabaseSync, q: { code: string; state: string; cookie: string | undefined }, appUrl: string, now = Date.now()): Promise<{ userId: number; ownerId: number; login: string; providerMfa: boolean }> {
  let st: SignInState;
  try {
    st = JSON.parse(decrypt(q.cookie ?? "")) as SignInState;
  } catch {
    throw new TeamError("Your sign-in expired. Please try again.", 400);
  }
  if (!q.state || q.state !== st.state || st.expires < now) throw new TeamError("Your sign-in expired. Please try again.", 400);
  const s = requireSettings(db, st.ownerId);
  const c = await redeemCode(creds(s), q.code, msRedirectUri(appUrl));
  const tid = String(c.tid ?? "");
  const oid = String(c.oid ?? "");
  const refuse = (why: string) => {
    audit(db, { userId: st.ownerId, actor: String(c.preferred_username ?? st.email), action: "auth.signin_refused", summary: `Microsoft sign-in refused for ${String(c.preferred_username ?? st.email)}: ${why}`, details: { tid, oid, why } });
    return new TeamError(why, 403);
  };
  if (c.aud !== s.client_id) throw refuse("The sign-in was issued for a different application.");
  if (!s.tenant_id || tid !== s.tenant_id || c.iss !== `${LOGIN}/${tid}/v2.0`) throw refuse("That Microsoft account belongs to a different organisation.");
  if (c.nonce !== st.nonce) throw refuse("The sign-in didn't match this browser session.");
  if (typeof c.exp === "number" && c.exp * 1000 < now) throw refuse("The sign-in has expired.");
  const m = db
    .prepare(`SELECT t.id, t.login, e.display_name, e.account_enabled FROM member_entra e JOIN team_members t ON t.id = e.member_id WHERE t.owner_user_id = ? AND e.tenant_id = ? AND e.object_id = ?`)
    .get(st.ownerId, tid, oid) as unknown as { id: number; login: string; display_name: string | null; account_enabled: number } | undefined;
  if (!m) throw refuse(`${String(c.preferred_username ?? "That Microsoft account")} isn't on this Release Steward team. Sign in with the work account your admin added.`);
  if (!m.account_enabled) throw refuse("Your account is marked as disabled in Microsoft Entra.");

  const name = typeof c.name === "string" ? c.name : m.display_name;
  let userId = (db.prepare(`SELECT user_id FROM entra_users WHERE tenant_id = ? AND object_id = ?`).get(tid, oid) as unknown as { user_id: number } | undefined)?.user_id;
  if (userId) db.prepare(`UPDATE users SET login = ?, name = ?, email = ?, updated_at = datetime('now') WHERE id = ?`).run(m.login, name, m.login, userId);
  else {
    const next = (db.prepare(`SELECT COALESCE(MIN(github_id), 0) - 1 AS g FROM users WHERE github_id < 0`).get() as unknown as { g: number }).g;
    userId = Number(db.prepare(`INSERT INTO users (github_id, login, name, email, avatar_url) VALUES (?, ?, ?, ?, NULL)`).run(next, m.login, name, m.login).lastInsertRowid);
    db.prepare(`INSERT INTO entra_users (user_id, tenant_id, object_id) VALUES (?, ?, ?)`).run(userId, tid, oid);
  }
  db.prepare(`UPDATE team_members SET user_id = ? WHERE id = ?`).run(userId, m.id);
  db.prepare(`UPDATE member_entra SET signed_in_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), display_name = COALESCE(?, display_name) WHERE member_id = ?`).run(name, m.id);
  audit(db, { userId: st.ownerId, actor: m.login, action: "auth.signin", summary: `${name ?? m.login} signed in with Microsoft (confirmed against Microsoft Entra)`, details: { tid, oid } });
  // Microsoft reports how the person authenticated; "mfa" in amr means a second factor was used.
  const providerMfa = Array.isArray(c.amr) && (c.amr as unknown[]).includes("mfa");
  return { userId, ownerId: st.ownerId, login: m.login, providerMfa };
}
