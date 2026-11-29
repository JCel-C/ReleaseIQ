import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { GhCommit, GhPull, GhRelease, GhRepo, GhUser } from "../server/github";

// ---------------------------------------------------------------------------
// Row types (what the API returns)
// ---------------------------------------------------------------------------

export interface UserRow {
  id: number;
  github_id: number;
  login: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
}

export interface RepositoryRow {
  id: number;
  github_id: number;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  private: number;
  default_branch: string;
  language: string | null;
  html_url: string;
  pushed_at: string | null;
  connected_at: string;
  last_synced_at: string | null;
}

export interface RepositorySummary extends RepositoryRow {
  pull_count: number;
  commit_count: number;
  release_count: number;
  last_sync_status: string | null;
  last_sync_error: string | null;
}

export interface PullRow {
  id: number;
  number: number;
  title: string;
  state: string;
  draft: number;
  merged: number;
  author_login: string | null;
  head_ref: string | null;
  base_ref: string | null;
  labels: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  merged_at: string | null;
}

export interface CommitRow {
  id: number;
  sha: string;
  message: string;
  author_name: string | null;
  author_login: string | null;
  committed_at: string;
  html_url: string;
}

export interface ReleaseRow {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: number;
  prerelease: number;
  author_login: string | null;
  html_url: string;
  published_at: string | null;
  created_at: string;
  /** From the Release Intelligence Engine (null until assessed). */
  risk_score: number | null;
  risk_level: string | null;
  recommendation: string | null;
}

export interface SyncRunRow {
  id: number;
  status: "running" | "succeeded" | "failed";
  scope: string;
  pulls_imported: number;
  commits_imported: number;
  releases_imported: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

type Params = Record<string, SQLInputValue>;
const b = (v: boolean | undefined) => (v ? 1 : 0);

// ---------------------------------------------------------------------------
// Users, tokens, sessions
// ---------------------------------------------------------------------------

export function upsertUser(db: DatabaseSync, u: GhUser): UserRow {
  db.prepare(
    `INSERT INTO users (github_id, login, name, email, avatar_url)
     VALUES (:github_id, :login, :name, :email, :avatar_url)
     ON CONFLICT(github_id) DO UPDATE SET login = excluded.login, name = excluded.name,
       email = excluded.email, avatar_url = excluded.avatar_url, updated_at = datetime('now')`,
  ).run({ github_id: u.id, login: u.login, name: u.name, email: u.email, avatar_url: u.avatar_url });
  return db.prepare(`SELECT id, github_id, login, name, email, avatar_url FROM users WHERE github_id = ?`).get(u.id) as unknown as UserRow;
}

export function saveGithubToken(db: DatabaseSync, userId: number, encToken: string, tokenType: string, scopes: string) {
  db.prepare(
    `INSERT INTO github_accounts (user_id, access_token_enc, token_type, scopes)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET access_token_enc = excluded.access_token_enc,
       token_type = excluded.token_type, scopes = excluded.scopes, updated_at = datetime('now')`,
  ).run(userId, encToken, tokenType, scopes);
}

export function getGithubAccount(db: DatabaseSync, userId: number) {
  return db.prepare(`SELECT access_token_enc, scopes, connected_at FROM github_accounts WHERE user_id = ?`).get(userId) as unknown as
    | { access_token_enc: string; scopes: string; connected_at: string }
    | undefined;
}

export function createSession(db: DatabaseSync, id: string, userId: number, expiresAt: Date) {
  db.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
  db.prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)`).run(id, userId, toSqlDate(expiresAt));
}

export function getSessionUser(db: DatabaseSync, sessionId: string): UserRow | undefined {
  return db
    .prepare(
      `SELECT u.id, u.github_id, u.login, u.name, u.email, u.avatar_url
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.expires_at > datetime('now')`,
    )
    .get(sessionId) as unknown as UserRow | undefined;
}

export function deleteSession(db: DatabaseSync, sessionId: string) {
  db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
}

// ---------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------

export function connectRepository(db: DatabaseSync, userId: number, r: GhRepo): RepositoryRow {
  db.prepare(
    `INSERT INTO repositories (user_id, github_id, owner, name, full_name, description, private, default_branch, language, html_url, pushed_at)
     VALUES (:user_id, :github_id, :owner, :name, :full_name, :description, :private, :default_branch, :language, :html_url, :pushed_at)
     ON CONFLICT(user_id, github_id) DO UPDATE SET owner = excluded.owner, name = excluded.name, full_name = excluded.full_name,
       description = excluded.description, private = excluded.private, default_branch = excluded.default_branch,
       language = excluded.language, html_url = excluded.html_url, pushed_at = excluded.pushed_at`,
  ).run({
    user_id: userId,
    github_id: r.id,
    owner: r.owner.login,
    name: r.name,
    full_name: r.full_name,
    description: r.description,
    private: b(r.private),
    default_branch: r.default_branch || "main",
    language: r.language,
    html_url: r.html_url,
    pushed_at: r.pushed_at,
  } satisfies Params);
  return db.prepare(`SELECT * FROM repositories WHERE user_id = ? AND github_id = ?`).get(userId, r.id) as unknown as RepositoryRow;
}

export function listRepositories(db: DatabaseSync, userId: number): RepositorySummary[] {
  return db
    .prepare(
      `SELECT r.*,
         (SELECT COUNT(*) FROM pull_requests p WHERE p.repository_id = r.id) AS pull_count,
         (SELECT COUNT(*) FROM commits c WHERE c.repository_id = r.id) AS commit_count,
         (SELECT COUNT(*) FROM releases l WHERE l.repository_id = r.id) AS release_count,
         (SELECT status FROM sync_runs s WHERE s.repository_id = r.id ORDER BY s.id DESC LIMIT 1) AS last_sync_status,
         (SELECT error FROM sync_runs s WHERE s.repository_id = r.id ORDER BY s.id DESC LIMIT 1) AS last_sync_error
       FROM repositories r WHERE r.user_id = ? ORDER BY r.connected_at DESC, r.id DESC`,
    )
    .all(userId) as unknown as RepositorySummary[];
}

export function getRepository(db: DatabaseSync, userId: number, id: number): RepositorySummary | undefined {
  return listRepositories(db, userId).find((r) => r.id === id);
}

export function deleteRepository(db: DatabaseSync, userId: number, id: number) {
  return db.prepare(`DELETE FROM repositories WHERE id = ? AND user_id = ?`).run(id, userId).changes > 0;
}

export function connectedGithubIds(db: DatabaseSync, userId: number): Map<number, number> {
  const rows = db.prepare(`SELECT id, github_id FROM repositories WHERE user_id = ?`).all(userId) as unknown as { id: number; github_id: number }[];
  return new Map(rows.map((r) => [r.github_id, r.id]));
}

// ---------------------------------------------------------------------------
// Imported entities (upserts keep imports idempotent)
// ---------------------------------------------------------------------------

export function upsertPull(db: DatabaseSync, repoId: number, p: GhPull) {
  db.prepare(
    `INSERT INTO pull_requests (repository_id, github_id, number, title, body, state, draft, merged, author_login, head_ref, base_ref,
       merge_commit_sha, labels, html_url, created_at, updated_at, closed_at, merged_at)
     VALUES (:repository_id, :github_id, :number, :title, :body, :state, :draft, :merged, :author_login, :head_ref, :base_ref,
       :merge_commit_sha, :labels, :html_url, :created_at, :updated_at, :closed_at, :merged_at)
     ON CONFLICT(repository_id, number) DO UPDATE SET title = excluded.title, body = excluded.body, state = excluded.state,
       draft = excluded.draft, merged = excluded.merged, head_ref = excluded.head_ref, base_ref = excluded.base_ref,
       merge_commit_sha = excluded.merge_commit_sha, labels = excluded.labels, updated_at = excluded.updated_at,
       closed_at = excluded.closed_at, merged_at = excluded.merged_at, imported_at = datetime('now')`,
  ).run({
    repository_id: repoId,
    github_id: p.id,
    number: p.number,
    title: p.title,
    body: p.body,
    state: p.state,
    draft: b(p.draft),
    merged: b(!!p.merged_at),
    author_login: p.user?.login ?? null,
    head_ref: p.head?.ref ?? null,
    base_ref: p.base?.ref ?? null,
    merge_commit_sha: p.merge_commit_sha,
    labels: JSON.stringify((p.labels ?? []).map((l) => l.name)),
    html_url: p.html_url,
    created_at: p.created_at,
    updated_at: p.updated_at,
    closed_at: p.closed_at,
    merged_at: p.merged_at,
  } satisfies Params);
}

export function upsertCommit(db: DatabaseSync, repoId: number, c: GhCommit) {
  db.prepare(
    `INSERT INTO commits (repository_id, sha, message, author_name, author_email, author_login, committed_at, parent_count, html_url)
     VALUES (:repository_id, :sha, :message, :author_name, :author_email, :author_login, :committed_at, :parent_count, :html_url)
     ON CONFLICT(repository_id, sha) DO UPDATE SET author_login = excluded.author_login, imported_at = datetime('now')`,
  ).run({
    repository_id: repoId,
    sha: c.sha,
    message: c.commit.message,
    author_name: c.commit.author?.name ?? null,
    author_email: c.commit.author?.email ?? null,
    author_login: c.author?.login ?? null,
    committed_at: c.commit.committer?.date ?? c.commit.author?.date ?? new Date().toISOString(),
    parent_count: c.parents?.length ?? 1,
    html_url: c.html_url,
  } satisfies Params);
}

export function upsertRelease(db: DatabaseSync, repoId: number, r: GhRelease) {
  db.prepare(
    `INSERT INTO releases (repository_id, github_id, tag_name, name, body, draft, prerelease, target_commitish, author_login, html_url, created_at, published_at)
     VALUES (:repository_id, :github_id, :tag_name, :name, :body, :draft, :prerelease, :target_commitish, :author_login, :html_url, :created_at, :published_at)
     ON CONFLICT(repository_id, github_id) DO UPDATE SET tag_name = excluded.tag_name, name = excluded.name, body = excluded.body,
       draft = excluded.draft, prerelease = excluded.prerelease, published_at = excluded.published_at, imported_at = datetime('now')`,
  ).run({
    repository_id: repoId,
    github_id: r.id,
    tag_name: r.tag_name,
    name: r.name,
    body: r.body,
    draft: b(r.draft),
    prerelease: b(r.prerelease),
    target_commitish: r.target_commitish,
    author_login: r.author?.login ?? null,
    html_url: r.html_url,
    created_at: r.created_at,
    published_at: r.published_at,
  } satisfies Params);
}

export function listPulls(db: DatabaseSync, repoId: number, limit = 50, offset = 0): PullRow[] {
  return db
    .prepare(
      `SELECT id, number, title, state, draft, merged, author_login, head_ref, base_ref, labels, html_url, created_at, updated_at, merged_at
       FROM pull_requests WHERE repository_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
    )
    .all(repoId, limit, offset) as unknown as PullRow[];
}

export function listCommits(db: DatabaseSync, repoId: number, limit = 50, offset = 0): CommitRow[] {
  return db
    .prepare(`SELECT id, sha, message, author_name, author_login, committed_at, html_url FROM commits WHERE repository_id = ? ORDER BY committed_at DESC LIMIT ? OFFSET ?`)
    .all(repoId, limit, offset) as unknown as CommitRow[];
}

export function listReleases(db: DatabaseSync, repoId: number, limit = 50, offset = 0): ReleaseRow[] {
  return db
    .prepare(
      `SELECT r.id, r.tag_name, r.name, r.body, r.draft, r.prerelease, r.author_login, r.html_url, r.published_at, r.created_at,
              a.risk_score, a.risk_level, a.recommendation
       FROM releases r LEFT JOIN release_assessments a ON a.release_id = r.id
       WHERE r.repository_id = ? ORDER BY COALESCE(r.published_at, r.created_at) DESC LIMIT ? OFFSET ?`,
    )
    .all(repoId, limit, offset) as unknown as ReleaseRow[];
}

// ---------------------------------------------------------------------------
// Sync runs
// ---------------------------------------------------------------------------

export function startSyncRun(db: DatabaseSync, repoId: number, scope: object): number {
  const r = db.prepare(`INSERT INTO sync_runs (repository_id, status, scope) VALUES (?, 'running', ?)`).run(repoId, JSON.stringify(scope));
  return Number(r.lastInsertRowid);
}

export function finishSyncRun(db: DatabaseSync, runId: number, repoId: number, result: { status: "succeeded" | "failed"; pulls: number; commits: number; releases: number; error?: string }) {
  db.prepare(
    `UPDATE sync_runs SET status = ?, pulls_imported = ?, commits_imported = ?, releases_imported = ?, error = ?, finished_at = datetime('now') WHERE id = ?`,
  ).run(result.status, result.pulls, result.commits, result.releases, result.error ?? null, runId);
  if (result.status === "succeeded") db.prepare(`UPDATE repositories SET last_synced_at = datetime('now') WHERE id = ?`).run(repoId);
}

export function listSyncRuns(db: DatabaseSync, repoId: number, limit = 10): SyncRunRow[] {
  return db.prepare(`SELECT * FROM sync_runs WHERE repository_id = ? ORDER BY id DESC LIMIT ?`).all(repoId, limit) as unknown as SyncRunRow[];
}

export function hasRunningSync(db: DatabaseSync, repoId: number) {
  return !!db.prepare(`SELECT 1 FROM sync_runs WHERE repository_id = ? AND status = 'running' AND started_at > datetime('now', '-10 minutes')`).get(repoId);
}

function toSqlDate(d: Date) {
  return d.toISOString().replace("T", " ").slice(0, 19);
}

// ---------------------------------------------------------------------------
// Repository manifests (dependency graph inputs)
// ---------------------------------------------------------------------------

/** Replace the stored manifests of a repository with the files just fetched. */
export function replaceManifests(db: DatabaseSync, repoId: number, files: { path: string; sha: string; content: string }[]) {
  db.prepare(`DELETE FROM repository_manifests WHERE repository_id = ?`).run(repoId);
  const ins = db.prepare(`INSERT INTO repository_manifests (repository_id, path, sha, content) VALUES (?, ?, ?, ?)`);
  for (const f of files) ins.run(repoId, f.path, f.sha, f.content);
}

export function listManifests(db: DatabaseSync, userId: number) {
  return db
    .prepare(
      `SELECT m.repository_id, m.path, m.content FROM repository_manifests m
       JOIN repositories r ON r.id = m.repository_id WHERE r.user_id = ? ORDER BY m.repository_id, m.path`,
    )
    .all(userId) as unknown as { repository_id: number; path: string; content: string }[];
}
