import type { DatabaseSync } from "node:sqlite";
import { listConnectors, refreshWorkItems } from "../workitems/connectors";
import { recentRepoRefs } from "../workitems/links";
import { reviewPending } from "../deployments";
import { afterSync } from "../readiness";
import { refreshPipelines } from "../pipelines/store";
import { orgState } from "../org";
import { getDb } from "../db";
import { canonicalJson } from "../delivery/evidence";
import { assessPullRequest, type CommitPayload, type PrPayload } from "../engine/pr";
import { testEvidenceFor } from "../testresults/store";
import { ENGINE_VERSION, type Assessment } from "../engine/types";
import { GitHubError, type GitHubClient } from "../server/github";
import { accessForRepo, clientForUser, installHint } from "../github/app";
import { finishSyncRun, startSyncRun, type RepositoryRow } from "../db/queries";
import { importRepository } from "../server/importer";
import { audit } from "../governance/audit";
import { syncApprovals } from "../governance/store";
import { publish } from "./bus";
import { clearSyncProblem, problemKind, recordSyncProblem } from "./syncHealth";
import { ensureWebhook, saveWebhookStatus } from "./webhooks";

/**
 * Live ingestion: incremental sync of one repository, re-assessment, PR candidates, events.
 * Called by the GitHub webhook endpoint (seconds after a push/PR/release) and by the background
 * scheduler (safety net). Runs are serialised per repository and coalesced.
 */

export type SyncReason = "webhook" | "schedule" | "connect" | "manual" | "tests" | "deployment";

/** Small limits: live syncs only need what changed recently. Full history comes from the Connect import. */
export const LIVE_LIMITS = { pulls: 40, commits: 150, releases: 30 };
const MAX_OPEN_PRS = 25;

type RepoWithUser = RepositoryRow & { user_id: number };

export function repoById(db: DatabaseSync, repositoryId: number): RepoWithUser | undefined {
  return db.prepare(`SELECT * FROM repositories WHERE id = ?`).get(repositoryId) as unknown as RepoWithUser | undefined;
}

export function reposByGithubId(db: DatabaseSync, githubId: number): RepoWithUser[] {
  return db.prepare(`SELECT * FROM repositories WHERE github_id = ?`).all(githubId) as unknown as RepoWithUser[];
}

/** GitHub client for a user without touching request cookies (usable from background jobs). */
export { clientForUser };

// ------------------------------------------------------------------ per-repo serialisation
const g = globalThis as unknown as { __releaseiqLocks?: Map<number, { running: Promise<SyncSummary>; again: SyncOptions | null }> };
const locks = (g.__releaseiqLocks ??= new Map());

export interface SyncOptions {
  reason: SyncReason;
  manifests?: boolean;
  /** PRs to (re)assess even if their updated_at hasn't changed (e.g. from a webhook). */
  prNumbers?: number[];
}

export interface SyncSummary {
  repositoryId: number;
  status: "succeeded" | "failed" | "skipped";
  releasesChanged: number;
  prsAssessed: number;
  prsClosed: number;
  error?: string;
  durationMs: number;
}

/** Run a sync; if one is already running for this repo, queue exactly one follow-up and share its result. */
export function syncRepository(repositoryId: number, opts: SyncOptions, db = getDb()): Promise<SyncSummary> {
  const cur = locks.get(repositoryId);
  if (cur) {
    cur.again = { reason: opts.reason, manifests: cur.again?.manifests || opts.manifests, prNumbers: [...(cur.again?.prNumbers ?? []), ...(opts.prNumbers ?? [])] };
    return cur.running;
  }
  const entry = { running: Promise.resolve(null as unknown as SyncSummary), again: null as SyncOptions | null };
  entry.running = (async () => {
    let result = await runSync(db, repositoryId, opts);
    while (entry.again) {
      const next = entry.again;
      entry.again = null;
      result = await runSync(db, repositoryId, next);
    }
    locks.delete(repositoryId);
    return result;
  })();
  locks.set(repositoryId, entry);
  return entry.running;
}

async function runSync(db: DatabaseSync, repositoryId: number, opts: SyncOptions): Promise<SyncSummary> {
  const t0 = Date.now();
  const base = { repositoryId, releasesChanged: 0, prsAssessed: 0, prsClosed: 0 };
  const repo = repoById(db, repositoryId);
  if (!repo) return { ...base, status: "skipped", error: "Repository not found", durationMs: 0 };
  const org = orgState(db, repo.user_id);
  if (org?.state.readOnly) return { ...base, status: "skipped", error: org.state.reason ?? "Organisation is read-only", durationMs: 0 };
  const ev = { userId: repo.user_id, repositoryId, repository: repo.full_name };

  const scope = { pulls: true, commits: true, releases: true, manifests: !!opts.manifests };
  let access: Awaited<ReturnType<typeof accessForRepo>> = null;
  try {
    try {
      access = await accessForRepo(db, repo);
      if (!access) throw new GitHubError("GitHub isn't connected. Please reconnect GitHub.", 401);
    } catch (e) {
      // The import never started: record the run, so the bell, the Connect page and monitoring see it.
      finishSyncRun(db, startSyncRun(db, repositoryId, scope), repositoryId, { status: "failed", pulls: 0, commits: 0, releases: 0, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
    const gh = access.client;
    const before = snapshotAssessments(db, repositoryId);
    const imported = await importRepository(db, gh, repo, scope, LIVE_LIMITS);
    if (imported.status === "failed") throw imported.cause ?? new Error(imported.error ?? "Import failed");

    // Releases whose assessment is new or changed
    const after = snapshotAssessments(db, repositoryId);
    let releasesChanged = 0;
    for (const [releaseId, a] of after) {
      const prev = before.get(releaseId);
      if (prev && prev.input_hash === a.input_hash) continue;
      releasesChanged++;
      publish({ ...ev, type: "release.assessed", title: `${a.tag_name} ${prev ? "re-assessed" : "assessed"}: ${a.risk_score}/100 · ${a.recommendation}`, href: `/releases/live-${releaseId}`, riskScore: a.risk_score, decision: a.recommendation });
      audit(db, { userId: repo.user_id, actor: "system", action: prev ? "assessment.release.changed" : "assessment.release.created", repositoryId, subject: `${repo.full_name} ${a.tag_name}`, summary: `${a.tag_name} ${prev ? "re-assessed" : "assessed"}: risk ${a.risk_score}/100, ${a.recommendation}${prev ? ` (was ${prev.risk_score}/100)` : ""}`, details: { releaseId, inputHash: a.input_hash, previousInputHash: prev?.input_hash ?? null } });
    }

    const prs = await refreshPrCandidates(db, gh, repo, new Set(opts.prNumbers ?? []));
    // Work items referenced by recent PRs and commits (Jira / Azure DevOps). Never fails the sync.
    if (listConnectors(db, repo.user_id).length) {
      const wi = await refreshWorkItems(db, repo.user_id, recentRepoRefs(db, repo.user_id, repositoryId)).catch((e) => ({ fetched: 0, errors: [String(e)] }));
      if (wi.errors.length) console.warn(`[releaseiq] work items: ${wi.errors.join("; ")}`);
      await afterSync(db, repo.user_id); // sprints and fix versions for Release readiness
    }
    // CI/CD runs for the tracked commits (GitHub Actions + connected tools). Never fails the sync.
    const pl = await refreshPipelines(db, repo.user_id, { github: { client: gh, repoFullName: repo.full_name } }).catch((e) => ({ runs: 0, errors: [String(e)] }));
    if (pl.errors.length) console.warn(`[releaseiq] pipelines: ${pl.errors.join("; ")}`);
    const gov = syncApprovals(db, repo.user_id);
    await reviewPending(db, repo.user_id).catch(() => 0); // deployments waiting on a change that just got (re)assessed
    if (gov.requested || gov.superseded) publish({ ...ev, type: "governance.changed", title: `${gov.requested} approval${gov.requested === 1 ? "" : "s"} requested`, detail: gov.superseded ? `${gov.superseded} superseded after re-assessment` : repo.full_name, href: "/approvals" });
    const ended = clearSyncProblem(db, repositoryId);
    if (ended) {
      audit(db, { userId: repo.user_id, actor: "system", action: "sync.recovered", repositoryId, subject: repo.full_name, summary: `${repo.full_name} is syncing again (it stopped on ${ended.since.slice(0, 10)})` });
      if (opts.reason === "schedule") publish({ ...ev, type: "sync.completed", title: `${repo.full_name} is syncing again` });
    }
    const summary: SyncSummary = { ...base, status: "succeeded", releasesChanged, prsAssessed: prs.assessed, prsClosed: prs.closed, durationMs: Date.now() - t0 };
    if (opts.reason !== "schedule" || releasesChanged || prs.assessed || prs.closed) {
      audit(db, { userId: repo.user_id, actor: opts.reason === "webhook" ? "github" : opts.reason === "manual" ? "user" : "system", action: "sync.completed", repositoryId, subject: repo.full_name, summary: `Synced (${opts.reason}): ${releasesChanged} release assessment(s) changed, ${prs.assessed} PR(s) scored, ${prs.closed} closed`, details: { reason: opts.reason, durationMs: Date.now() - t0 } });
      publish({ ...ev, type: "sync.completed", title: `${repo.full_name} synced`, detail: `${releasesChanged} release assessment${releasesChanged === 1 ? "" : "s"} changed, ${prs.assessed} PR${prs.assessed === 1 ? "" : "s"} scored (${opts.reason})` });
    }
    return summary;
  } catch (e) {
    let error = e instanceof Error ? e.message : String(e);
    // A repository read with a person's token that GitHub refuses: point at the GitHub App.
    if (access?.via !== "app" && problemKind(e) === "access") error += installHint(repo.full_name);
    // The background sync retries every 2 minutes: log and announce a lasting problem once, not every time.
    const { isNew } = recordSyncProblem(db, repositoryId, problemKind(e), error);
    if (isNew || opts.reason === "manual") publish({ ...ev, type: "sync.failed", title: `${repo.full_name} sync failed`, detail: error });
    if (isNew || opts.reason === "manual") audit(db, { userId: repo.user_id, actor: "system", action: "sync.failed", repositoryId, subject: repo.full_name, summary: `Sync failed (${opts.reason}): ${error}` });
    return { ...base, status: "failed", error, durationMs: Date.now() - t0 };
  }
}

function snapshotAssessments(db: DatabaseSync, repositoryId: number) {
  const rows = db
    .prepare(`SELECT a.release_id, a.input_hash, a.risk_score, a.recommendation, r.tag_name FROM release_assessments a JOIN releases r ON r.id = a.release_id WHERE a.repository_id = ?`)
    .all(repositoryId) as unknown as { release_id: number; input_hash: string; risk_score: number; recommendation: string; tag_name: string }[];
  return new Map(rows.map((r) => [r.release_id, r]));
}

// ------------------------------------------------------------------ PR candidates

/** Score every open PR whose content changed since its last assessment; close candidates that are no longer open. */
export async function refreshPrCandidates(db: DatabaseSync, gh: GitHubClient, repo: RepoWithUser, force = new Set<number>()) {
  const open = db
    .prepare(`SELECT number, updated_at FROM pull_requests WHERE repository_id = ? AND state = 'open' AND draft = 0 ORDER BY updated_at DESC LIMIT ?`)
    .all(repo.id, MAX_OPEN_PRS) as unknown as { number: number; updated_at: string }[];
  const known = new Map(
    (db.prepare(`SELECT number, pr_updated_at, engine_version, state FROM pr_assessments WHERE repository_id = ?`).all(repo.id) as unknown as { number: number; pr_updated_at: string; engine_version: string; state: string }[]).map((r) => [r.number, r]),
  );
  let assessed = 0;
  for (const pr of open) {
    const k = known.get(pr.number);
    if (k && k.state === "open" && k.pr_updated_at === pr.updated_at && k.engine_version === ENGINE_VERSION && !force.has(pr.number)) continue;
    if (await assessPrCandidate(db, gh, repo, pr.number)) assessed++;
  }
  // Close candidates that GitHub no longer reports as open
  const openSet = new Set(open.map((p) => p.number));
  let closed = 0;
  for (const [number, k] of known) {
    if (k.state !== "open" || openSet.has(number)) continue;
    const row = db.prepare(`SELECT state, merged, title FROM pull_requests WHERE repository_id = ? AND number = ?`).get(repo.id, number) as unknown as { state: string; merged: number; title: string } | undefined;
    if (row && row.state === "open") continue; // still open (e.g. beyond MAX_OPEN_PRS or a draft)
    const state = row?.merged ? "merged" : "closed";
    db.prepare(`UPDATE pr_assessments SET state = ? WHERE repository_id = ? AND number = ?`).run(state, repo.id, number);
    closed++;
    publish({ userId: repo.user_id, repositoryId: repo.id, repository: repo.full_name, type: "pr.closed", title: `PR #${number} ${state}`, detail: row?.title });
    audit(db, { userId: repo.user_id, actor: "github", action: `assessment.pr.${state}`, repositoryId: repo.id, subject: `${repo.full_name} PR #${number}`, summary: `PR #${number} ${state}${row?.title ? `: ${row.title}` : ""}` });
  }
  return { assessed, closed };
}

/** Fetch one PR and its commits from GitHub, assess it, store it and publish the result. */
export async function assessPrCandidate(db: DatabaseSync, gh: GitHubClient, repo: RepoWithUser, number: number): Promise<Assessment | null> {
  let pr: PrPayload & { state: string; html_url: string; merged?: boolean };
  try {
    pr = await gh.get(`/repos/${repo.full_name}/pulls/${number}`);
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return null;
    throw e;
  }
  if (pr.state !== "open" || pr.draft) return null;
  const commits = await gh.paginate<CommitPayload>(`/repos/${repo.full_name}/pulls/${number}/commits`, 250);
  const latest = db
    .prepare(`SELECT tag_name, name, published_at, created_at FROM releases WHERE repository_id = ? AND draft = 0 ORDER BY COALESCE(published_at, created_at) DESC LIMIT 1`)
    .get(repo.id) as unknown as { tag_name: string; name: string | null; published_at: string | null; created_at: string } | undefined;
  const prior = (
    db
      .prepare(`SELECT sha, message, author_name, author_login, committed_at, parent_count FROM commits WHERE repository_id = ? AND committed_at <= ? ORDER BY committed_at DESC LIMIT 100`)
      .all(repo.id, pr.created_at) as unknown as { sha: string; message: string; author_name: string | null; author_login: string | null; committed_at: string; parent_count: number }[]
  ).map(
    (c): CommitPayload => ({
      sha: c.sha,
      commit: { message: c.message, author: { name: c.author_name ?? c.author_login ?? "unknown", date: c.committed_at }, committer: { date: c.committed_at } },
      author: c.author_login ? { login: c.author_login } : null,
      parents: Array.from({ length: c.parent_count }, () => ({ sha: "" })),
    }),
  );

  // Results uploaded from CI for the PR's commits; the head commit's (listed last) win.
  const tests = testEvidenceFor(db, repo.id, [...commits.map((c) => c.sha), pr.head.sha]);
  const a = assessPullRequest({ repository: { fullName: repo.full_name, defaultBranch: repo.default_branch }, pr, commits, latestRelease: latest ?? null, priorCommits: prior, tests });
  const before = db.prepare(`SELECT input_hash, risk_score FROM pr_assessments WHERE repository_id = ? AND number = ?`).get(repo.id, number) as unknown as { input_hash: string; risk_score: number } | undefined;
  savePrAssessment(db, repo.id, { number, title: pr.title, author: pr.user?.login ?? null, htmlUrl: pr.html_url, headSha: pr.head.sha, prUpdatedAt: pr.updated_at }, a);
  if (before?.input_hash !== a.inputHash)
    audit(db, { userId: repo.user_id, actor: "system", action: before ? "assessment.pr.changed" : "assessment.pr.created", repositoryId: repo.id, subject: `${repo.full_name} PR #${number}`, summary: `PR #${number} ${before ? "re-assessed" : "assessed"}: risk ${a.risk.score}/100, ${a.recommendation.decision}${before ? ` (was ${before.risk_score}/100)` : ""} · ${pr.title}`, details: { inputHash: a.inputHash, previousInputHash: before?.input_hash ?? null, headSha: pr.head.sha } });
  publish({
    userId: repo.user_id,
    repositoryId: repo.id,
    repository: repo.full_name,
    type: "pr.assessed",
    title: `PR #${number} scored ${a.risk.score}/100 · ${a.recommendation.decision}`,
    detail: pr.title,
    href: `/releases/pr-${repo.id}-${number}`,
    riskScore: a.risk.score,
    decision: a.recommendation.decision,
  });
  return a;
}

export function savePrAssessment(
  db: DatabaseSync,
  repositoryId: number,
  pr: { number: number; title: string; author: string | null; htmlUrl: string; headSha: string | null; prUpdatedAt: string },
  a: Assessment,
) {
  db.prepare(
    `INSERT INTO pr_assessments (repository_id, number, title, author_login, html_url, head_sha, state, pr_updated_at, engine_version, input_hash, risk_score, risk_level, decision, content, assessed_at)
     VALUES (?,?,?,?,?,?,'open',?,?,?,?,?,?,?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(repository_id, number) DO UPDATE SET title = excluded.title, author_login = excluded.author_login, html_url = excluded.html_url,
       head_sha = excluded.head_sha, state = 'open', pr_updated_at = excluded.pr_updated_at, engine_version = excluded.engine_version,
       input_hash = excluded.input_hash, risk_score = excluded.risk_score, risk_level = excluded.risk_level, decision = excluded.decision,
       content = excluded.content, assessed_at = excluded.assessed_at`,
  ).run(repositoryId, pr.number, pr.title, pr.author, pr.htmlUrl, pr.headSha, pr.prUpdatedAt, a.engineVersion, a.inputHash, a.risk.score, a.risk.level, a.recommendation.decision, canonicalJson(a, 0));
}

// ------------------------------------------------------------------ webhooks for all repos

export async function ensureAllWebhooks(db = getDb(), userId?: number) {
  const repos = (userId ? db.prepare(`SELECT * FROM repositories WHERE user_id = ?`).all(userId) : db.prepare(`SELECT * FROM repositories`).all()) as unknown as RepoWithUser[];
  const out: { repository: string; status: string; error?: string }[] = [];
  for (const repo of repos) {
    // Repositories read through the GitHub App get the app's webhooks; no repository hook needed.
    const access = await accessForRepo(db, repo).catch(() => null);
    if (!access || access.via === "app") continue;
    const s = await ensureWebhook(access.client, repo.full_name);
    saveWebhookStatus(db, repo.id, s);
    out.push({ repository: repo.full_name, status: s.status, error: s.error });
  }
  return out;
}

/** Keep the audit trail bounded: background syncs run every couple of minutes. */
export function pruneSyncRuns(db = getDb(), keepPerRepo = 200) {
  db.prepare(
    `DELETE FROM sync_runs WHERE id IN (
       SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY repository_id ORDER BY id DESC) AS rn FROM sync_runs) WHERE rn > ?)`,
  ).run(keepPerRepo);
}
