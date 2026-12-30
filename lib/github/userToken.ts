import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../db";
import { getGithubAccount, saveGithubToken } from "../db/queries";
import { decrypt, encrypt } from "../server/crypto";
import { GitHubError, renewUserToken, type UserToken } from "../server/github";

/**
 * A person's GitHub login token, kept working between logins (docs/GITHUB_INTEGRATION.md).
 *
 * A GitHub App's login tokens expire after 8 hours and come with a refresh token that lasts 6 months.
 * GitHub accepts each refresh token once and answers with a new pair, so renewals for one person never
 * run side by side, and a renewal never overwrites a newer login. Logins without a refresh token (an
 * OAuth App, or expiry turned off) are used as they are.
 */

/** Renew this long before the token expires, so a long import doesn't lose access half-way. */
const EARLY_MS = 15 * 60_000;

/** Shown to customers, and recognised by `needsReconnect` (lib/monitoring/checks.ts). */
export const LOGIN_EXPIRED = "The GitHub login has expired. Please reconnect GitHub.";

interface RenewalRow {
  refresh_token_enc: string;
  access_expires_at: string;
  refresh_expires_at: string | null;
  refused_at: string | null;
}

const renewalFor = (db: DatabaseSync, userId: number) =>
  db.prepare(`SELECT refresh_token_enc, access_expires_at, refresh_expires_at, refused_at FROM github_token_renewals WHERE user_id = ?`).get(userId) as unknown as RenewalRow | undefined;

const inSeconds = (now: number, s: number) => new Date(now + s * 1000).toISOString();

function write(db: DatabaseSync, userId: number, t: UserToken, now: number) {
  saveGithubToken(db, userId, encrypt(t.accessToken), t.tokenType, t.scopes);
  if (!t.refreshToken || !t.expiresIn) {
    db.prepare(`DELETE FROM github_token_renewals WHERE user_id = ?`).run(userId);
    return;
  }
  db.prepare(
    `INSERT INTO github_token_renewals (user_id, refresh_token_enc, access_expires_at, refresh_expires_at, refused_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?)
     ON CONFLICT(user_id) DO UPDATE SET refresh_token_enc = excluded.refresh_token_enc, access_expires_at = excluded.access_expires_at,
       refresh_expires_at = excluded.refresh_expires_at, refused_at = NULL, updated_at = excluded.updated_at`,
  ).run(userId, encrypt(t.refreshToken), inSeconds(now, t.expiresIn), t.refreshExpiresIn ? inSeconds(now, t.refreshExpiresIn) : null, new Date(now).toISOString());
}

/** Save what GitHub gave at login (access token, and its refresh token when there is one). */
export function saveLogin(db: DatabaseSync, userId: number, t: UserToken, now = Date.now()) {
  transaction(db, () => write(db, userId, t, now));
}

const g = globalThis as unknown as { __riqTokenRenewals?: Map<number, Promise<string | null>> };
const renewing = (g.__riqTokenRenewals ??= new Map());

/**
 * A working token for this person, renewed when it's about to expire. Null when they never connected GitHub.
 * Throws a 401 GitHubError when only a new login can help, and another error when it may work next time.
 */
export async function userToken(db: DatabaseSync, userId: number, now = Date.now()): Promise<string | null> {
  const acct = getGithubAccount(db, userId);
  if (!acct) return null;
  const r = renewalFor(db, userId);
  if (!r || Date.parse(r.access_expires_at) - EARLY_MS > now) return decrypt(acct.access_token_enc);
  let job = renewing.get(userId);
  if (!job) {
    job = renew(db, userId, r, now).finally(() => renewing.delete(userId));
    renewing.set(userId, job);
  }
  return job;
}

async function renew(db: DatabaseSync, userId: number, r: RenewalRow, now: number): Promise<string | null> {
  const stillValid = Date.parse(r.access_expires_at) > now;
  const current = () => {
    const acct = getGithubAccount(db, userId);
    return acct ? decrypt(acct.access_token_enc) : null;
  };
  // GitHub already refused this refresh token, or it's past its 6 months: don't keep asking.
  if (r.refused_at || (r.refresh_expires_at && Date.parse(r.refresh_expires_at) <= now)) {
    if (stillValid) return current();
    throw new GitHubError(LOGIN_EXPIRED, 401);
  }
  let t: UserToken;
  try {
    t = await renewUserToken({ clientId: process.env.GITHUB_CLIENT_ID ?? "", clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "", refreshToken: decrypt(r.refresh_token_enc) });
  } catch (e) {
    // They logged in again while we asked: use that login.
    if (renewalFor(db, userId)?.refresh_token_enc !== r.refresh_token_enc) return current();
    const refused = e instanceof GitHubError && e.status === 401;
    if (refused) db.prepare(`UPDATE github_token_renewals SET refused_at = ? WHERE user_id = ? AND refresh_token_enc = ?`).run(new Date(now).toISOString(), userId, r.refresh_token_enc);
    if (stillValid) return current();
    if (refused) throw new GitHubError(LOGIN_EXPIRED, 401);
    throw e;
  }
  // A newer login (or a deleted account) wins over this renewal.
  if (renewalFor(db, userId)?.refresh_token_enc !== r.refresh_token_enc) return current();
  // GitHub App logins have no scopes; keep whatever the login recorded if GitHub leaves them out.
  const scopes = t.scopes || getGithubAccount(db, userId)?.scopes || "";
  transaction(db, () => write(db, userId, { ...t, scopes }, now));
  return t.accessToken;
}
