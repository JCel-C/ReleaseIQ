import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { UserRow } from "../db/queries";
import { audit } from "../governance/audit";
import { decrypt, encrypt } from "../server/crypto";
import { resolveViewer } from "../team";
import { newSecret, otpauthUri, verifyCode } from "./totp";

/**
 * Login sessions and multi-factor authentication. No framework code here (see lib/server/session.ts
 * for cookies), so the rules are tested directly.
 *
 *   - A session lasts at most 12 hours, ends after 30 minutes without activity, and its cookie is
 *     a browser-session cookie (gone when the browser closes).
 *   - A session counts only once MFA is satisfied: by Microsoft (amr contains "mfa") or by a
 *     Release Steward authenticator code / one-time recovery code. Everyone, always.
 *   - Five wrong codes end the login attempt.
 */

export const SESSION_MAX_MS = 12 * 3600_000;
export const IDLE_MS = 30 * 60_000;
const TOUCH_EVERY_MS = 60_000;
export const MAX_FAILED = 5;
/** Wrong codes for one person, across login attempts, before the account pauses. */
export const ACCOUNT_MAX_FAILED = 10;
export const ACCOUNT_LOCK_MINUTES = 15;
const RECOVERY_CODES = 10;

export type MfaLevel = "pending" | "provider" | "totp" | "recovery";
export type LoginMethod = "github" | "microsoft";

export class AuthError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

interface StateRow {
  session_id: string;
  mfa: MfaLevel;
  method: LoginMethod;
  next_path: string | null;
  failed_attempts: number;
  created_at: string;
  last_seen_at: string;
}

const iso = (ms: number) => new Date(ms).toISOString();
const sqlDate = (ms: number) => iso(ms).replace("T", " ").slice(0, 19);
const safeNext = (p: string | null | undefined) => (p && /^\/(?!\/)[\w\-./?=&%#]*$/.test(p) ? p : null);

/** Create a login session. MFA is already satisfied when Microsoft reported it. */
export function createLoginSession(db: DatabaseSync, userId: number, o: { method: LoginMethod; providerMfa?: boolean; next?: string | null }, now = Date.now()): string {
  const id = randomBytes(32).toString("base64url");
  db.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
  db.prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)`).run(id, userId, sqlDate(now + SESSION_MAX_MS));
  db.prepare(`INSERT INTO session_state (session_id, mfa, method, next_path, created_at, last_seen_at, mfa_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    id,
    o.providerMfa ? "provider" : "pending",
    o.method,
    safeNext(o.next),
    iso(now),
    iso(now),
    o.providerMfa ? iso(now) : null,
  );
  return id;
}

export type SessionStatus =
  | { status: "none" }
  | { status: "expired"; reason: "idle" | "max" | "unknown" }
  | { status: "pending"; user: UserRow; method: LoginMethod; next: string | null; enrolled: boolean }
  | { status: "active"; user: UserRow; method: LoginMethod; mfa: MfaLevel };

/** Where a session cookie stands. Expired sessions are deleted. `touch` records activity (not for background polling). */
export function sessionStatus(db: DatabaseSync, sessionId: string | undefined | null, now = Date.now(), o: { touch?: boolean } = {}): SessionStatus {
  if (!sessionId) return { status: "none" };
  const row = db
    .prepare(`SELECT u.id, u.github_id, u.login, u.name, u.email, u.avatar_url, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(sessionId) as unknown as (UserRow & { expires_at: string }) | undefined;
  const st = db.prepare(`SELECT * FROM session_state WHERE session_id = ?`).get(sessionId) as unknown as StateRow | undefined;
  const end = (reason: "idle" | "max" | "unknown") => {
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
    return { status: "expired" as const, reason };
  };
  if (!row || !st) {
    if (row) db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId); // a session from before MFA: log in again
    return { status: "expired", reason: "unknown" };
  }
  if (Date.parse(`${row.expires_at.replace(" ", "T")}Z`) <= now || Date.parse(st.created_at) + SESSION_MAX_MS <= now) return end("max");
  if (Date.parse(st.last_seen_at) + IDLE_MS <= now) return end("idle");
  const { expires_at: _e, ...user } = row;
  void _e;
  if (st.mfa === "pending") return { status: "pending", user, method: st.method, next: st.next_path, enrolled: mfaEnrolled(db, user.id) };
  if (o.touch && Date.parse(st.last_seen_at) + TOUCH_EVERY_MS <= now) db.prepare(`UPDATE session_state SET last_seen_at = ? WHERE session_id = ?`).run(iso(now), sessionId);
  return { status: "active", user, method: st.method, mfa: st.mfa };
}

// ------------------------------------------------------------------ authenticator app

export function mfaEnrolled(db: DatabaseSync, userId: number): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM user_mfa WHERE user_id = ? AND confirmed_at IS NOT NULL`).get(userId));
}

const workspaceOf = (db: DatabaseSync, user: UserRow) => resolveViewer(db, user).id;

function pendingFor(db: DatabaseSync, sessionId: string, now: number): { user: UserRow; st: StateRow } {
  const s = sessionStatus(db, sessionId, now);
  if (s.status !== "pending") throw new AuthError(s.status === "active" ? "You're already logged in" : "Your login has expired. Please log in again.", s.status === "active" ? 409 : 401);
  return { user: s.user, st: db.prepare(`SELECT * FROM session_state WHERE session_id = ?`).get(sessionId) as unknown as StateRow };
}

/** Start setting up the authenticator app: a new secret (replacing an unfinished one), shown once as a QR code. */
export function beginEnrolment(db: DatabaseSync, sessionId: string, now = Date.now()): { secret: string; uri: string; account: string } {
  const { user } = pendingFor(db, sessionId, now);
  if (mfaEnrolled(db, user.id)) throw new AuthError("An authenticator app is already set up. Enter its code.", 409);
  const secret = newSecret();
  db.prepare(`INSERT INTO user_mfa (user_id, secret_enc) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, confirmed_at = NULL, last_step = 0`).run(user.id, encrypt(secret));
  const account = user.email || user.login;
  return { secret, uri: otpauthUri(secret, account), account };
}

const hashCode = (c: string) => createHash("sha256").update(c.toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex");
function newRecoveryCodes(db: DatabaseSync, userId: number): string[] {
  db.prepare(`DELETE FROM mfa_recovery_codes WHERE user_id = ?`).run(userId);
  const codes = Array.from({ length: RECOVERY_CODES }, () => {
    const raw = randomBytes(5).toString("hex"); // 10 hex characters
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  const ins = db.prepare(`INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)`);
  for (const c of codes) ins.run(userId, hashCode(c));
  return codes;
}

function satisfied(db: DatabaseSync, sessionId: string, level: MfaLevel, now: number) {
  db.prepare(`UPDATE session_state SET mfa = ?, mfa_at = ?, last_seen_at = ?, failed_attempts = 0 WHERE session_id = ?`).run(level, iso(now), iso(now), sessionId);
}

/** Throws while the person has had too many wrong codes recently (any login attempt, any browser). */
function assertAccountNotLocked(db: DatabaseSync, user: UserRow, now: number) {
  const since = iso(now - ACCOUNT_LOCK_MINUTES * 60_000);
  const r = db.prepare(`SELECT COUNT(*) AS n, MIN(at) AS first FROM auth_failures WHERE user_id = ? AND at > ?`).get(user.id, since) as unknown as { n: number; first: string | null };
  if (r.n < ACCOUNT_MAX_FAILED || !r.first) return;
  const minutes = Math.max(1, Math.ceil((Date.parse(r.first) + ACCOUNT_LOCK_MINUTES * 60_000 - now) / 60_000));
  throw new AuthError(`Too many wrong codes for this account. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`, 429);
}

function failed(db: DatabaseSync, sessionId: string, user: UserRow, st: StateRow, what: string, now: number): never {
  db.prepare(`INSERT INTO auth_failures (user_id, at) VALUES (?, ?)`).run(user.id, iso(now));
  db.prepare(`DELETE FROM auth_failures WHERE at < ?`).run(iso(now - 24 * 3600_000));
  const recent = (db.prepare(`SELECT COUNT(*) AS n FROM auth_failures WHERE user_id = ? AND at > ?`).get(user.id, iso(now - ACCOUNT_LOCK_MINUTES * 60_000)) as unknown as { n: number }).n;
  if (recent === ACCOUNT_MAX_FAILED) audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.account_locked", summary: `${user.login}'s account paused for ${ACCOUNT_LOCK_MINUTES} minutes after ${ACCOUNT_MAX_FAILED} wrong codes` });
  const n = st.failed_attempts + 1;
  audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.mfa_failed", summary: `Wrong ${what} for ${user.login} (attempt ${n} of ${MAX_FAILED})` });
  if (n >= MAX_FAILED) {
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
    audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.mfa_locked", summary: `Login for ${user.login} stopped after ${MAX_FAILED} wrong codes` });
    throw new AuthError(`Too many wrong codes. Please log in again.`, 401);
  }
  db.prepare(`UPDATE session_state SET failed_attempts = ? WHERE session_id = ?`).run(n, sessionId);
  throw new AuthError(`That code isn't right. ${MAX_FAILED - n} attempt${MAX_FAILED - n === 1 ? "" : "s"} left.`, 400);
}

/** Finish setting up: the first code proves the app works. Returns the one-time recovery codes. */
export function confirmEnrolment(db: DatabaseSync, sessionId: string, code: string, now = Date.now()): { recoveryCodes: string[]; next: string | null } {
  const { user, st } = pendingFor(db, sessionId, now);
  assertAccountNotLocked(db, user, now);
  const m = db.prepare(`SELECT secret_enc, confirmed_at FROM user_mfa WHERE user_id = ?`).get(user.id) as unknown as { secret_enc: string; confirmed_at: string | null } | undefined;
  if (!m || m.confirmed_at) throw new AuthError("Start setting up your authenticator app again.", 409);
  const step = verifyCode(decrypt(m.secret_enc), code, now);
  if (step === null) failed(db, sessionId, user, st, "authenticator code", now);
  db.prepare(`UPDATE user_mfa SET confirmed_at = ?, last_step = ? WHERE user_id = ?`).run(iso(now), step, user.id);
  const recoveryCodes = newRecoveryCodes(db, user.id);
  satisfied(db, sessionId, "totp", now);
  audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.mfa_enrolled", summary: `${user.login} set up an authenticator app for multi-factor authentication` });
  audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.signin", summary: `${user.login} logged in with ${st.method === "github" ? "GitHub" : "Microsoft"} and an authenticator code` });
  return { recoveryCodes, next: st.next_path };
}

/** Verify a returning person: an authenticator code, or one of their recovery codes. */
export function verifyMfa(db: DatabaseSync, sessionId: string, input: { code?: string; recoveryCode?: string }, now = Date.now()): { next: string | null; recoveryCodesLeft?: number } {
  const { user, st } = pendingFor(db, sessionId, now);
  assertAccountNotLocked(db, user, now);
  const how = st.method === "github" ? "GitHub" : "Microsoft";
  if (input.recoveryCode) {
    const h = hashCode(input.recoveryCode);
    const r = db.prepare(`UPDATE mfa_recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL`).run(iso(now), user.id, h);
    if (!r.changes) failed(db, sessionId, user, st, "recovery code", now);
    satisfied(db, sessionId, "recovery", now);
    const left = (db.prepare(`SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL`).get(user.id) as unknown as { n: number }).n;
    audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.signin", summary: `${user.login} logged in with ${how} and a recovery code (${left} left)` });
    return { next: st.next_path, recoveryCodesLeft: left };
  }
  const m = db.prepare(`SELECT secret_enc, last_step FROM user_mfa WHERE user_id = ? AND confirmed_at IS NOT NULL`).get(user.id) as unknown as { secret_enc: string; last_step: number } | undefined;
  if (!m) throw new AuthError("Set up your authenticator app first.", 409);
  const step = verifyCode(decrypt(m.secret_enc), input.code ?? "", now, m.last_step);
  if (step === null) failed(db, sessionId, user, st, "authenticator code", now);
  db.prepare(`UPDATE user_mfa SET last_step = ? WHERE user_id = ?`).run(step, user.id);
  satisfied(db, sessionId, "totp", now);
  audit(db, { userId: workspaceOf(db, user), actor: user.login, action: "auth.signin", summary: `${user.login} logged in with ${how} and an authenticator code` });
  return { next: st.next_path };
}

/** Remove someone's authenticator app and recovery codes (lost phone); they set it up again at their next login. */
export function resetMfa(db: DatabaseSync, userId: number, actor: string, workspaceId: number): void {
  const u = db.prepare(`SELECT login FROM users WHERE id = ?`).get(userId) as unknown as { login: string } | undefined;
  if (!u) throw new AuthError("Person not found", 404);
  db.prepare(`DELETE FROM user_mfa WHERE user_id = ?`).run(userId);
  db.prepare(`DELETE FROM mfa_recovery_codes WHERE user_id = ?`).run(userId);
  db.prepare(`DELETE FROM auth_failures WHERE user_id = ?`).run(userId); // an admin reset also lifts a lockout
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  audit(db, { userId: workspaceId, actor, action: "auth.mfa_reset", subject: u.login, summary: `${actor} reset multi-factor authentication for ${u.login}; they set up an authenticator app again at their next login` });
}
