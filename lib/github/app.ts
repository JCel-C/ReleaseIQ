import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { RepositoryRow } from "../db/queries";
import { GITHUB_API, GitHubClient, GitHubError, type GhRepo } from "../server/github";
import { userToken } from "./userToken";

/**
 * GitHub App (docs/GITHUB_INTEGRATION.md). A customer's GitHub organisation installs the Release Steward app on
 * the repositories it chooses, with read-only permissions. Release Steward then reads those repositories with
 * installation tokens that belong to the organisation and expire after an hour, instead of a person's
 * OAuth token with the broad `repo` scope. GitHub sends webhooks for the whole installation.
 *
 * Off unless GITHUB_APP_ID, GITHUB_APP_SLUG and GITHUB_APP_PRIVATE_KEY are set. Repositories that no
 * installation covers keep using the connecting person's token, so older workspaces work while they move.
 */

export interface AppConfig {
  appId: string;
  slug: string;
  privateKey: string;
  configured: boolean;
}

export function appConfig(): AppConfig {
  const appId = (process.env.GITHUB_APP_ID ?? "").trim();
  const slug = (process.env.GITHUB_APP_SLUG ?? "").trim();
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY ?? "";
  return { appId, slug, privateKey, configured: Boolean(/^\d+$/.test(appId) && /^[a-z0-9-]+$/.test(slug) && privateKey.trim()) };
}

/** The private key as GitHub gives it (PEM), with `\n` escapes, or base64 of the PEM (one line, for Key Vault and .env files). */
export function parsePrivateKey(raw: string): KeyObject {
  let pem = raw.trim();
  if (!pem.includes("-----BEGIN")) pem = Buffer.from(pem, "base64").toString("utf8").trim();
  pem = pem.replace(/\\n/g, "\n");
  try {
    return createPrivateKey(pem);
  } catch {
    throw new GitHubError("GITHUB_APP_PRIVATE_KEY isn't a valid private key (paste the .pem file, or its base64)", 500);
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** RS256 JSON Web Token that authenticates as the app itself (GitHub allows at most 10 minutes). */
export function appJwt(cfg: Pick<AppConfig, "appId" | "privateKey">, now = Date.now()): string {
  const iat = Math.floor(now / 1000) - 60; // allow for clock drift
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iat, exp: iat + 540, iss: cfg.appId }));
  const sig = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), parsePrivateKey(cfg.privateKey));
  return `${head}.${body}.${b64url(sig)}`;
}

async function asApp<T>(method: "GET" | "POST" | "DELETE", path: string, cfg = appConfig()): Promise<T> {
  const res = await fetch(`${GITHUB_API}${path}`, {
    method,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${appJwt(cfg)}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Release Steward" },
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = ((await res.json()) as { message?: string }).message ?? "";
    } catch {}
    throw new GitHubError(`GitHub App API ${res.status}${detail ? `: ${detail}` : ""}`, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// ------------------------------------------------------------------ installation tokens

const g = globalThis as unknown as { __riqInstallTokens?: Map<number, { token: string; expiresAt: number }> };
const tokens = (g.__riqInstallTokens ??= new Map());

/** Forget cached tokens (tests, or after an installation is removed). */
export function clearInstallationTokens(installationId?: number) {
  if (installationId === undefined) tokens.clear();
  else tokens.delete(installationId);
}

/** A token for one installation, reused until 5 minutes before it expires (GitHub issues them for 1 hour). */
export async function installationToken(installationId: number, now = Date.now()): Promise<string> {
  const hit = tokens.get(installationId);
  if (hit && hit.expiresAt - 5 * 60_000 > now) return hit.token;
  const r = await asApp<{ token: string; expires_at: string }>("POST", `/app/installations/${installationId}/access_tokens`);
  tokens.set(installationId, { token: r.token, expiresAt: Date.parse(r.expires_at) || now + 55 * 60_000 });
  return r.token;
}

export async function installationClient(installationId: number) {
  return new GitHubClient(await installationToken(installationId));
}

export interface GhInstallation {
  id: number;
  account: { login: string; id: number; type: string } | null;
  repository_selection: "all" | "selected";
  suspended_at: string | null;
  html_url?: string;
}

export const getInstallation = (installationId: number) => asApp<GhInstallation>("GET", `/app/installations/${installationId}`);
/** Uninstall the app from an account (used when the last workspace using it is deleted). */
export const deleteInstallation = (installationId: number) => asApp<void>("DELETE", `/app/installations/${installationId}`);

/** Repositories an installation can read. */
export async function installationRepositories(installationId: number, max = 1000): Promise<GhRepo[]> {
  const token = await installationToken(installationId);
  const out: GhRepo[] = [];
  for (let page = 1; out.length < max; page++) {
    const res = await fetch(`${GITHUB_API}/installation/repositories?per_page=100&page=${page}`, {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Release Steward" },
      cache: "no-store",
    });
    if (!res.ok) throw new GitHubError(`GitHub API ${res.status} listing the app's repositories`, res.status);
    const body = (await res.json()) as { total_count: number; repositories: GhRepo[] };
    out.push(...body.repositories);
    if (body.repositories.length < 100 || out.length >= body.total_count) break;
  }
  return out.slice(0, max);
}

// ------------------------------------------------------------------ installations per workspace

export interface InstallationRow {
  installation_id: number;
  user_id: number;
  account_login: string;
  account_type: string;
  repository_selection: string;
  suspended_at: string | null;
  added_by: string | null;
  created_at: string;
}

export function saveInstallation(db: DatabaseSync, workspaceId: number, i: GhInstallation, addedBy: string | null) {
  db.prepare(
    `INSERT INTO github_installations (user_id, installation_id, account_login, account_type, repository_selection, suspended_at, added_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, installation_id) DO UPDATE SET account_login = excluded.account_login, account_type = excluded.account_type,
       repository_selection = excluded.repository_selection, suspended_at = excluded.suspended_at,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(workspaceId, i.id, i.account?.login ?? "", i.account?.type ?? "", i.repository_selection, i.suspended_at, addedBy);
}

export function listInstallations(db: DatabaseSync, workspaceId: number): InstallationRow[] {
  return db.prepare(`SELECT * FROM github_installations WHERE user_id = ? ORDER BY lower(account_login)`).all(workspaceId) as unknown as InstallationRow[];
}

/** Workspaces that added an installation (GitHub's webhooks name the installation, not the workspace). */
export function workspacesForInstallation(db: DatabaseSync, installationId: number): number[] {
  return (db.prepare(`SELECT user_id FROM github_installations WHERE installation_id = ?`).all(installationId) as unknown as { user_id: number }[]).map((r) => r.user_id);
}

export function updateInstallationState(db: DatabaseSync, installationId: number, patch: { suspendedAt?: string | null; selection?: string }) {
  if (patch.suspendedAt !== undefined) db.prepare(`UPDATE github_installations SET suspended_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE installation_id = ?`).run(patch.suspendedAt, installationId);
  if (patch.selection) db.prepare(`UPDATE github_installations SET repository_selection = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE installation_id = ?`).run(patch.selection, installationId);
}

export function removeInstallation(db: DatabaseSync, installationId: number, workspaceId?: number) {
  if (workspaceId === undefined) db.prepare(`DELETE FROM github_installations WHERE installation_id = ?`).run(installationId);
  else db.prepare(`DELETE FROM github_installations WHERE installation_id = ? AND user_id = ?`).run(installationId, workspaceId);
  clearInstallationTokens(installationId);
}

export const ownerOf = (fullName: string) => fullName.split("/")[0].toLowerCase();

/** The workspace's active installation on the account that owns a repository, if any. */
export function installationFor(db: DatabaseSync, workspaceId: number, fullName: string): InstallationRow | undefined {
  return db
    .prepare(`SELECT * FROM github_installations WHERE user_id = ? AND lower(account_login) = ? AND suspended_at IS NULL LIMIT 1`)
    .get(workspaceId, ownerOf(fullName)) as unknown as InstallationRow | undefined;
}

/**
 * The connecting person's login token (legacy, and for login-only calls such as /user/installations), renewed
 * when it's about to expire. Null when they never connected GitHub; throws when the login can't be renewed.
 */
export async function clientForUser(db: DatabaseSync, userId: number): Promise<GitHubClient | null> {
  const token = await userToken(db, userId);
  return token ? new GitHubClient(token) : null;
}

export interface RepoAccess {
  client: GitHubClient;
  via: "app" | "user";
  installationId?: number;
}

/**
 * How to read one repository: the GitHub App installation on its owner when there is one, otherwise the
 * token of the person who connected it. Null when neither exists.
 */
export async function accessForRepo(db: DatabaseSync, repo: Pick<RepositoryRow, "full_name"> & { user_id: number }): Promise<RepoAccess | null> {
  if (appConfig().configured) {
    const inst = installationFor(db, repo.user_id, repo.full_name);
    if (inst) return { client: await installationClient(inst.installation_id), via: "app", installationId: inst.installation_id };
  }
  const client = await clientForUser(db, repo.user_id);
  return client ? { client, via: "user" } : null;
}

/** Explains a failed read of a repository the app doesn't cover yet. */
export function installHint(fullName: string): string {
  return appConfig().configured ? ` Install the Release Steward GitHub App on ${fullName.split("/")[0]} (Connect page) so Release Steward can read it.` : "";
}

/**
 * Installations the signed-in person can see for this app. Needs a GitHub App user token, which every
 * login gives once GITHUB_CLIENT_ID is the app's client ID; an older OAuth App token is refused (403).
 */
export async function userInstallations(userClient: GitHubClient): Promise<GhInstallation[]> {
  const r = await userClient.get<{ installations: GhInstallation[] }>(`/user/installations?per_page=100`);
  return r.installations;
}

export function installUrl(state: string, cfg = appConfig()) {
  return `https://github.com/apps/${cfg.slug}/installations/new?state=${encodeURIComponent(state)}`;
}

export function manageUrl(i: Pick<InstallationRow, "installation_id" | "account_login" | "account_type">) {
  return i.account_type === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(i.account_login)}/settings/installations/${i.installation_id}`
    : `https://github.com/settings/installations/${i.installation_id}`;
}
