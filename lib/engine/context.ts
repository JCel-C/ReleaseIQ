import type { DatabaseSync } from "node:sqlite";
import type { CommitInput, PullInput, ReleaseContext, ReleaseInput } from "./types";
import { testEvidenceFor } from "../testresults/store";

/**
 * Builds the engine input for one release from imported data.
 *
 * Attribution rule: a release contains every merged PR (into the default branch) and every
 * default-branch commit that landed after the previous published release and at or before this one.
 * Drafts are ordered by created_at. Ordering is by timestamp and then id, so it is fully deterministic.
 */

interface ReleaseRowDb {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: number;
  prerelease: number;
  ts: string;
}

const toRelease = (r: ReleaseRowDb): ReleaseInput => ({
  id: r.id,
  tagName: r.tag_name,
  name: r.name,
  body: r.body,
  draft: !!r.draft,
  prerelease: !!r.prerelease,
  publishedAt: r.ts,
});

export function listReleaseTimeline(db: DatabaseSync, repositoryId: number): ReleaseInput[] {
  const rows = db
    .prepare(
      `SELECT id, tag_name, name, body, draft, prerelease, COALESCE(published_at, created_at) AS ts
       FROM releases WHERE repository_id = ? ORDER BY ts ASC, id ASC`,
    )
    .all(repositoryId) as unknown as ReleaseRowDb[];
  return rows.map(toRelease);
}

export function buildContext(db: DatabaseSync, repositoryId: number, releaseId: number, timeline = listReleaseTimeline(db, repositoryId)): ReleaseContext {
  const repo = db.prepare(`SELECT id, full_name, default_branch FROM repositories WHERE id = ?`).get(repositoryId) as unknown as
    | { id: number; full_name: string; default_branch: string }
    | undefined;
  if (!repo) throw new Error(`Repository ${repositoryId} not found`);

  const idx = timeline.findIndex((r) => r.id === releaseId);
  if (idx < 0) throw new Error(`Release ${releaseId} not found in repository ${repositoryId}`);
  const release = timeline[idx];
  // Previous = latest earlier non-draft release (drafts were never shipped, so they don't close a window).
  const previous = [...timeline.slice(0, idx)].reverse().find((r) => !r.draft) ?? null;
  const start = previous?.publishedAt ?? null;
  const end = release.publishedAt;

  const pulls = (
    db
      .prepare(
        `SELECT number, title, body, labels, author_login, head_ref, base_ref, merge_commit_sha, created_at, merged_at, draft
         FROM pull_requests
         WHERE repository_id = ? AND merged = 1 AND merged_at IS NOT NULL
           AND (base_ref IS NULL OR base_ref = ?)
           AND merged_at <= ? AND (? IS NULL OR merged_at > ?)
         ORDER BY merged_at ASC, number ASC`,
      )
      .all(repositoryId, repo.default_branch, end, start, start) as unknown as {
      number: number;
      title: string;
      body: string | null;
      labels: string;
      author_login: string | null;
      head_ref: string | null;
      base_ref: string | null;
      merge_commit_sha: string | null;
      created_at: string;
      merged_at: string;
      draft: number;
    }[]
  ).map(
    (p): PullInput => ({
      number: p.number,
      title: p.title,
      body: p.body,
      labels: safeLabels(p.labels),
      author: p.author_login,
      headRef: p.head_ref,
      baseRef: p.base_ref,
      mergeCommitSha: p.merge_commit_sha,
      createdAt: p.created_at,
      mergedAt: p.merged_at,
      draft: !!p.draft,
    }),
  );

  const commits = (
    db
      .prepare(
        `SELECT sha, message, COALESCE(author_login, author_name) AS author, committed_at, parent_count
         FROM commits WHERE repository_id = ? AND committed_at <= ? AND (? IS NULL OR committed_at > ?)
         ORDER BY committed_at ASC, sha ASC`,
      )
      .all(repositoryId, end, start, start) as unknown as { sha: string; message: string; author: string | null; committed_at: string; parent_count: number }[]
  ).map((c): CommitInput => ({ sha: c.sha, message: c.message, author: c.author, committedAt: c.committed_at, parentCount: c.parent_count }));

  const priorAuthors = new Set(
    start
      ? (
          db
            .prepare(`SELECT DISTINCT COALESCE(author_login, author_name) AS a FROM commits WHERE repository_id = ? AND committed_at <= ? AND COALESCE(author_login, author_name) IS NOT NULL`)
            .all(repositoryId, start) as unknown as { a: string }[]
        ).map((r) => r.a)
      : [],
  );

  const oldest = db.prepare(`SELECT MIN(committed_at) AS t FROM commits WHERE repository_id = ?`).get(repositoryId) as unknown as { t: string | null };

  // Test results uploaded from CI for the window's commits, oldest first (the newest commit with results wins, per suite;
  // same order as lib/pipelines subjectShas so Release Details shows what was scored).
  const tests = testEvidenceFor(db, repositoryId, [...commits.map((c) => c.sha), ...pulls.map((p) => p.mergeCommitSha).filter((x): x is string => !!x)]);

  return {
    repository: { id: repo.id, fullName: repo.full_name, defaultBranch: repo.default_branch },
    release,
    previous,
    window: { start, end },
    pulls,
    commits,
    priorAuthors,
    oldestImportedCommitAt: oldest?.t ?? null,
    ...(tests ? { tests } : {}),
  };
}

function safeLabels(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
