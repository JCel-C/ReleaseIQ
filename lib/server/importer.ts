import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../db";
import { assessRepository } from "../engine/store";
import { finishSyncRun, replaceManifests, startSyncRun, upsertCommit, upsertPull, upsertRelease, type RepositoryRow } from "../db/queries";
import { MANIFEST_PATHS } from "../graph/manifests";
import { importLimits } from "./config";
import { GitHubError, type GitHubClient } from "./github";

export interface ImportScope {
  pulls: boolean;
  commits: boolean;
  releases: boolean;
  /** Dependency manifests for the dependency graph (default: on). */
  manifests?: boolean;
}

export interface ImportResult {
  runId: number;
  status: "succeeded" | "failed";
  pulls: number;
  commits: number;
  releases: number;
  error?: string;
  /** What stopped a failed import, for callers that need the GitHub status. */
  cause?: unknown;
  durationMs: number;
  /** Manifest files found on the default branch (dependency graph inputs). */
  manifests?: string[];
  /** Release Intelligence Engine run after a successful import. */
  assessments?: { assessed: number; unchanged: number; error?: string };
}

/**
 * Import pull requests, commits and releases for one repository into the local DB.
 * Idempotent: everything is upserted, so re-running refreshes existing rows.
 * Fetches from GitHub first, then writes each entity type in a single transaction.
 */
export async function importRepository(db: DatabaseSync, gh: GitHubClient, repo: RepositoryRow, scope: ImportScope, limits = importLimits): Promise<ImportResult> {
  const t0 = Date.now();
  const runId = startSyncRun(db, repo.id, scope);
  const counts = { pulls: 0, commits: 0, releases: 0 };

  try {
    if (scope.pulls) {
      const pulls = await gh.pulls(repo.full_name, limits.pulls);
      transaction(db, () => pulls.forEach((p) => upsertPull(db, repo.id, p)));
      counts.pulls = pulls.length;
    }
    if (scope.commits) {
      try {
        const commits = await gh.commits(repo.full_name, limits.commits, repo.default_branch);
        transaction(db, () => commits.forEach((c) => upsertCommit(db, repo.id, c)));
        counts.commits = commits.length;
      } catch (e) {
        if (!(e instanceof GitHubError && e.status === 409)) throw e; // empty repository → zero commits
      }
    }
    if (scope.releases) {
      const releases = await gh.releases(repo.full_name, limits.releases);
      transaction(db, () => releases.forEach((r) => upsertRelease(db, repo.id, r)));
      counts.releases = releases.length;
    }
    let manifests: string[] | undefined;
    if (scope.manifests !== false) {
      const found: { path: string; sha: string; content: string }[] = [];
      for (const path of MANIFEST_PATHS) {
        const f = await gh.fileContent(repo.full_name, path, repo.default_branch);
        if (f) found.push({ path, ...f });
      }
      transaction(db, () => replaceManifests(db, repo.id, found));
      manifests = found.map((f) => f.path);
    }
    finishSyncRun(db, runId, repo.id, { status: "succeeded", ...counts });
    // Re-assess releases. Unchanged inputs are skipped by hash. Engine errors never fail the import.
    let assessments: ImportResult["assessments"];
    try {
      const a = assessRepository(db, repo.id);
      assessments = { assessed: a.assessed, unchanged: a.unchanged };
    } catch (e) {
      assessments = { assessed: 0, unchanged: 0, error: e instanceof Error ? e.message : String(e) };
    }
    return { runId, status: "succeeded", ...counts, durationMs: Date.now() - t0, manifests, assessments };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    finishSyncRun(db, runId, repo.id, { status: "failed", ...counts, error: message });
    return { runId, status: "failed", ...counts, error: message, cause: e, durationMs: Date.now() - t0 };
  }
}
