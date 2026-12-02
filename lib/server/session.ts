import { cookies } from "next/headers";
import { isPublic } from "../live/publicUrl";
import { getDb } from "../db";
import { createSession, deleteSession, getGithubAccount, getSessionUser, type UserRow } from "../db/queries";
import { resolveViewer, type Viewer } from "../team";
import { decrypt, randomToken } from "./crypto";
import { GitHubClient } from "./github";

export const SESSION_COOKIE = "riq_session";
export const STATE_COOKIE = "riq_oauth_state";
export const MS_STATE_COOKIE = "riq_ms_state";
const SESSION_DAYS = 30;

const secure = () => process.env.NODE_ENV === "production" && isPublic();

export async function startSession(userId: number) {
  const id = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  createSession(getDb(), id, userId, expires);
  (await cookies()).set(SESSION_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", expires });
}

export async function currentUser(): Promise<UserRow | null> {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id) return null;
  return getSessionUser(getDb(), id) ?? null;
}

/** The signed-in person resolved to their workspace (see lib/team.ts). `id` is the workspace. */
export async function currentViewer(): Promise<Viewer | null> {
  const person = await currentUser();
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

export function oauthStateCookie(state: string) {
  return { name: STATE_COOKIE, value: state, httpOnly: true, sameSite: "lax" as const, secure: secure(), path: "/", maxAge: 600 };
}

/** Microsoft sign-in state (encrypted JSON: state, nonce, workspace, email), 10 minutes. */
export function msStateCookie(value: string) {
  return { name: MS_STATE_COOKIE, value, httpOnly: true, sameSite: "lax" as const, secure: secure(), path: "/", maxAge: 600 };
}
