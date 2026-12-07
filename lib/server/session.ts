import { cookies } from "next/headers";
import { isPublic } from "../live/publicUrl";
import { getDb } from "../db";
import { deleteSession, getGithubAccount, type UserRow } from "../db/queries";
import { createLoginSession, sessionStatus, type LoginMethod, type SessionStatus } from "../auth/sessions";
import { resolveViewer, type Viewer } from "../team";
import { decrypt } from "./crypto";
import { GitHubClient } from "./github";

export const SESSION_COOKIE = "riq_session";
export const STATE_COOKIE = "riq_oauth_state";
export const MS_STATE_COOKIE = "riq_ms_state";

const secure = () => process.env.NODE_ENV === "production" && isPublic();

/**
 * Start a login. The cookie has no expiry date, so it ends when the browser closes; the server
 * also ends the session after 30 minutes idle or 12 hours (lib/auth/sessions.ts). Until MFA is
 * satisfied the session is "pending" and nothing but the MFA step can use it.
 */
export async function startSession(userId: number, o: { method: LoginMethod; providerMfa?: boolean; next?: string | null }) {
  const id = createLoginSession(getDb(), userId, o);
  (await cookies()).set(SESSION_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/" });
}

/** The session cookie's state: none, expired, pending (MFA still to do) or active. */
export async function loginState(o: { touch?: boolean } = {}): Promise<SessionStatus & { sessionId: string | null }> {
  const id = (await cookies()).get(SESSION_COOKIE)?.value ?? null;
  return { ...sessionStatus(getDb(), id, Date.now(), o), sessionId: id };
}

/** The logged-in person (MFA done). `touch: false` for background polling, so it doesn't count as activity. */
export async function currentUser(o: { touch?: boolean } = {}): Promise<UserRow | null> {
  const s = await loginState({ touch: o.touch ?? true });
  return s.status === "active" ? s.user : null;
}

/** The signed-in person resolved to their workspace (see lib/team.ts). `id` is the workspace. */
export async function currentViewer(o: { touch?: boolean } = {}): Promise<Viewer | null> {
  const person = await currentUser(o);
  return person ? resolveViewer(getDb(), person) : null;
}

export async function endSession() {
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (id) deleteSession(getDb(), id);
  jar.delete(SESSION_COOKIE);
}

/** GitHub client for the signed-in user, or null if they never connected GitHub. */
export function githubFor(userId: number): GitHubClient | null {
  const acct = getGithubAccount(getDb(), userId);
  return acct ? new GitHubClient(decrypt(acct.access_token_enc)) : null;
}

export function oauthStateCookie(state: string, name = STATE_COOKIE) {
  return { name, value: state, httpOnly: true, sameSite: "lax" as const, secure: secure(), path: "/", maxAge: 600 };
}

/** Microsoft sign-in state (encrypted JSON: state, nonce, workspace, email), 10 minutes. */
export function msStateCookie(value: string) {
  return { name: MS_STATE_COOKIE, value, httpOnly: true, sameSite: "lax" as const, secure: secure(), path: "/", maxAge: 600 };
}
