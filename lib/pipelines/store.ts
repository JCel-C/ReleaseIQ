import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { decrypt, encrypt } from "../server/crypto";
import type { Assessment } from "../engine/types";
import type { GitHubClient } from "../server/github";
import { awsRuns, awsTest, azureRuns, azureTest, githubRuns, gitlabRuns, gitlabTest, jenkinsRuns, jenkinsTest, type FetchContext } from "./providers";
import { PROVIDER_NAME, summarize, type ChangePipelines, type PipelineProvider, type PipelineRun, type PipelineSummary, type Stage } from "./types";

/**
 * CI/CD pipeline connectors and the cache of runs matched to the commits Release Steward tracks.
 *
 *   GitHub Actions   always on for connected repositories (uses the GitHub sign-in, no connector)
 *   AWS              access key ID + secret access key (read-only IAM policy), region
 *   Azure Pipelines  organisation URL + personal access token with Build (Read), optional projects
 *   Jenkins          Jenkins URL, user + API token, job names (folders as "folder/job")
 *   GitLab CI        GitLab URL (https://gitlab.com by default), token with read_api, project paths
 *
 * Secrets are encrypted with SESSION_SECRET and never returned. Runs are fetched after each sync
 * (never failing it) and read from the cache by the screens, the policy and the methodology checks.
 */

export type ConnectorProvider = Exclude<PipelineProvider, "github">;
export const CONNECTOR_PROVIDERS: ConnectorProvider[] = ["aws", "azure", "jenkins", "gitlab"];

export interface PipelineConnectorView {
  id: number;
  provider: ConnectorProvider;
  baseUrl: string | null;
  username: string | null; // AWS access key ID (shown masked), Jenkins user
  region: string | null;
  projects: string[]; // Azure / GitLab projects, Jenkins jobs
  lastSyncAt: string | null;
  lastError: string | null;
  runs: number;
}

export class PipelineConnectorError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

interface Row {
  id: number;
  user_id: number;
  provider: ConnectorProvider;
  base_url: string | null;
  username: string | null;
  secret_enc: string;
  config: string;
  last_sync_at: string | null;
  last_error: string | null;
}
interface Config {
  region?: string;
  projects?: string[];
}

const FRESH_MS = 3 * 60_000;
const parseConfig = (s: string): Config => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};
const maskKey = (k: string | null) => (k && k.length > 8 ? `${k.slice(0, 4)}…${k.slice(-4)}` : k);

const rowOf = (db: DatabaseSync, userId: number, p: ConnectorProvider) => db.prepare(`SELECT * FROM pipeline_connectors WHERE user_id = ? AND provider = ?`).get(userId, p) as unknown as Row | undefined;
const rows = (db: DatabaseSync, userId: number) => db.prepare(`SELECT * FROM pipeline_connectors WHERE user_id = ? ORDER BY provider`).all(userId) as unknown as Row[];

export function listPipelineConnectors(db: DatabaseSync, userId: number): PipelineConnectorView[] {
  return rows(db, userId).map((r) => {
    const c = parseConfig(r.config);
    return {
      id: r.id,
      provider: r.provider,
      baseUrl: r.base_url,
      username: r.provider === "aws" ? maskKey(r.username) : r.username,
      region: c.region ?? null,
      projects: c.projects ?? [],
      lastSyncAt: r.last_sync_at,
      lastError: r.last_error,
      runs: (db.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs WHERE user_id = ? AND provider = ?`).get(r.user_id, r.provider) as unknown as { n: number }).n,
    };
  });
}

function httpsUrl(raw: unknown, what: string, fallback?: string): string {
  const v = typeof raw === "string" && raw.trim() ? raw.trim() : fallback;
  if (!v) throw new PipelineConnectorError(`Enter the ${what} URL`);
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new PipelineConnectorError("That isn't a valid URL");
  }
  if (u.protocol !== "https:") throw new PipelineConnectorError("Use an https:// URL");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

const list = (v: unknown, re: RegExp): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim().replace(/^\/+|\/+$/g, "")).filter((x) => x && re.test(x)))].slice(0, 20) : [];

export function savePipelineConnector(db: DatabaseSync, userId: number, actor: string, input: Record<string, unknown>): PipelineConnectorView {
  const provider = input.provider as ConnectorProvider;
  if (!CONNECTOR_PROVIDERS.includes(provider)) throw new PipelineConnectorError("provider must be aws, azure, jenkins or gitlab");
  const existing = rowOf(db, userId, provider);
  const prev = existing ? parseConfig(existing.config) : {};
  const secretIn = typeof input.secret === "string" ? input.secret.trim() : "";
  const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  let baseUrl: string | null = null;
  let username: string | null = null;
  const config: Config = {};

  if (provider === "aws") {
    username = str(input.username, 128) ?? (existing && !str(input.username) ? existing.username : null);
    if (!username || !/^(AKIA|ASIA)[A-Z0-9]{12,124}$/.test(username)) throw new PipelineConnectorError("Enter the access key ID (it starts with AKIA)");
    const region = str(input.region, 32) ?? prev.region ?? "";
    if (!/^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(region)) throw new PipelineConnectorError("Enter an AWS region, such as us-east-1 or eu-west-1");
    config.region = region;
    if (!secretIn && (!existing || existing.username !== username)) throw new PipelineConnectorError("Enter the secret access key");
  } else if (provider === "azure") {
    baseUrl = httpsUrl(input.baseUrl, "Azure DevOps organisation");
    if (new URL(baseUrl).hostname === "dev.azure.com" && new URL(baseUrl).pathname.split("/").filter(Boolean).length < 1) throw new PipelineConnectorError("Include your organisation: https://dev.azure.com/your-org");
    config.projects = Array.isArray(input.projects) ? list(input.projects, /^[^/\\?#]{1,64}$/) : prev.projects ?? [];
  } else if (provider === "jenkins") {
    baseUrl = httpsUrl(input.baseUrl, "Jenkins");
    username = str(input.username);
    config.projects = Array.isArray(input.projects) ? list(input.projects, /^[^?#\\]{1,200}$/) : prev.projects ?? [];
    if (!config.projects.length) throw new PipelineConnectorError("Enter at least one Jenkins job name (use folder/job for jobs in folders)");
  } else {
    baseUrl = httpsUrl(input.baseUrl, "GitLab", "https://gitlab.com");
    config.projects = Array.isArray(input.projects) ? list(input.projects, /^[\w.-]+(\/[\w.-]+)+$|^\d+$/) : prev.projects ?? [];
    if (!config.projects.length) throw new PipelineConnectorError("Enter at least one GitLab project path, such as acme/payments-api");
  }
  if (!secretIn && !existing) throw new PipelineConnectorError(provider === "aws" ? "Enter the secret access key" : provider === "gitlab" ? "Enter a GitLab access token with read_api" : provider === "jenkins" ? "Enter a Jenkins API token" : "Enter a personal access token");
  const secret = secretIn ? encrypt(secretIn) : existing!.secret_enc;

  db.prepare(
    `INSERT INTO pipeline_connectors (user_id, provider, base_url, username, secret_enc, config, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET base_url = excluded.base_url, username = excluded.username, secret_enc = excluded.secret_enc, config = excluded.config, last_error = NULL, last_sync_at = NULL`,
  ).run(userId, provider, baseUrl, username, secret, JSON.stringify(config), actor);
  const where = provider === "aws" ? `${config.region}, key ${maskKey(username)}` : baseUrl;
  audit(db, { userId, actor, action: existing ? "pipeline.connector.updated" : "pipeline.connector.added", subject: PROVIDER_NAME[provider], summary: `${existing ? "Updated" : "Connected"} ${PROVIDER_NAME[provider]} (${where})${secretIn && existing ? ", new secret" : ""}`, details: { provider, baseUrl, username: provider === "aws" ? maskKey(username) : username, ...config, secretChanged: Boolean(secretIn) } });
  publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: `${PROVIDER_NAME[provider]} connected` });
  return listPipelineConnectors(db, userId).find((c) => c.provider === provider)!;
}

export function removePipelineConnector(db: DatabaseSync, userId: number, actor: string, provider: ConnectorProvider): void {
  const r = rowOf(db, userId, provider);
  if (!r) throw new PipelineConnectorError("Connector not found", 404);
  db.prepare(`DELETE FROM pipeline_connectors WHERE id = ?`).run(r.id);
  db.prepare(`DELETE FROM pipeline_runs WHERE user_id = ? AND provider = ?`).run(userId, provider);
  audit(db, { userId, actor, action: "pipeline.connector.removed", subject: PROVIDER_NAME[provider], summary: `Disconnected ${PROVIDER_NAME[provider]}`, details: { provider } });
  publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: `${PROVIDER_NAME[provider]} disconnected` });
}

// ------------------------------------------------------------------ fetching

function fetchFor(r: Row, ctx: FetchContext): Promise<PipelineRun[]> {
  const secret = decrypt(r.secret_enc);
  const c = parseConfig(r.config);
  if (r.provider === "aws") return awsRuns({ accessKeyId: r.username!, secretAccessKey: secret, region: c.region ?? "us-east-1" }, ctx);
  if (r.provider === "azure") return azureRuns(r.base_url!, secret, c.projects ?? [], ctx);
  if (r.provider === "jenkins") return jenkinsRuns(r.base_url!, r.username, secret, c.projects ?? [], ctx);
  return gitlabRuns(r.base_url!, secret, c.projects ?? [], ctx);
}

export async function testPipelineConnector(db: DatabaseSync, userId: number, provider: ConnectorProvider): Promise<{ ok: boolean; detail: string }> {
  const r = rowOf(db, userId, provider);
  if (!r) throw new PipelineConnectorError("Connector not found", 404);
  const secret = decrypt(r.secret_enc);
  const c = parseConfig(r.config);
  try {
    const detail =
      provider === "aws" ? await awsTest({ accessKeyId: r.username!, secretAccessKey: secret, region: c.region ?? "us-east-1" })
      : provider === "azure" ? await azureTest(r.base_url!, secret)
      : provider === "jenkins" ? await jenkinsTest(r.base_url!, r.username, secret)
      : await gitlabTest(r.base_url!, secret);
    db.prepare(`UPDATE pipeline_connectors SET last_error = NULL WHERE id = ?`).run(r.id);
    return { ok: true, detail };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    db.prepare(`UPDATE pipeline_connectors SET last_error = ? WHERE id = ?`).run(detail, r.id);
    return { ok: false, detail };
  }
}

/** Commits worth matching: recent commits, PR heads and merge commits across the workspace's repositories. */
export function trackedShas(db: DatabaseSync, userId: number, limit = 400): Set<string> {
  const q = (sql: string) => (db.prepare(sql).all(userId, limit) as unknown as { sha: string | null }[]).map((r) => r.sha?.toLowerCase()).filter((s): s is string => !!s && /^[0-9a-f]{40}$/.test(s));
  return new Set([
    ...q(`SELECT c.sha FROM commits c JOIN repositories r ON r.id = c.repository_id WHERE r.user_id = ? ORDER BY c.committed_at DESC LIMIT ?`),
    ...q(`SELECT p.head_sha AS sha FROM pr_assessments p JOIN repositories r ON r.id = p.repository_id WHERE r.user_id = ? ORDER BY p.id DESC LIMIT ?`),
    ...q(`SELECT p.merge_commit_sha AS sha FROM pull_requests p JOIN repositories r ON r.id = p.repository_id WHERE r.user_id = ? ORDER BY p.updated_at DESC LIMIT ?`),
  ]);
}

const finishedIds = (db: DatabaseSync, userId: number, provider: PipelineProvider) =>
  new Set((db.prepare(`SELECT run_id FROM pipeline_runs WHERE user_id = ? AND provider = ? AND status IN ('succeeded','failed','cancelled') AND stages <> '[]'`).all(userId, provider) as unknown as { run_id: string }[]).map((r) => r.run_id));

function saveRuns(db: DatabaseSync, userId: number, runs: PipelineRun[]): void {
  const up = db.prepare(
    `INSERT INTO pipeline_runs (user_id, provider, run_id, tool, kind, pipeline, status, commit_sha, branch, environment, stages, url, started_at, finished_at, fetched_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(user_id, provider, run_id) DO UPDATE SET tool = excluded.tool,
       kind = CASE WHEN pipeline_runs.kind = 'deploy' THEN 'deploy' ELSE excluded.kind END,
       pipeline = excluded.pipeline, status = excluded.status, commit_sha = excluded.commit_sha, branch = excluded.branch,
       environment = COALESCE(excluded.environment, pipeline_runs.environment),
       stages = CASE WHEN excluded.stages = '[]' THEN pipeline_runs.stages ELSE excluded.stages END,
       url = excluded.url, started_at = excluded.started_at, finished_at = excluded.finished_at, fetched_at = excluded.fetched_at`,
  );
  for (const r of runs) up.run(userId, r.provider, r.runId, r.tool, r.kind, r.pipeline, r.status, r.commitSha, r.branch, r.environment, JSON.stringify(r.stages), r.url, r.startedAt, r.finishedAt);
}

/**
 * Fetch runs for the workspace's tracked commits: GitHub Actions for this repository, then every
 * connector that hasn't been checked in the last few minutes. Never throws; failures are recorded
 * on the connector (last_error) and returned.
 */
export async function refreshPipelines(
  db: DatabaseSync,
  userId: number,
  opts: { github?: { client: GitHubClient; repoFullName: string }; force?: boolean } = {},
): Promise<{ runs: number; errors: string[] }> {
  const shas = trackedShas(db, userId);
  const errors: string[] = [];
  let count = 0;
  if (!shas.size) return { runs: 0, errors };
  if (opts.github) {
    try {
      const runs = await githubRuns(opts.github.client, { repoFullName: opts.github.repoFullName, shas, done: finishedIds(db, userId, "github") });
      saveRuns(db, userId, runs);
      count += runs.length;
    } catch (e) {
      errors.push(`GitHub Actions: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const cutoff = new Date(Date.now() - FRESH_MS).toISOString();
  for (const r of rows(db, userId)) {
    if (!opts.force && r.last_sync_at && r.last_sync_at > cutoff) continue;
    try {
      const runs = await fetchFor(r, { repoFullName: "", shas, done: finishedIds(db, userId, r.provider) });
      saveRuns(db, userId, runs);
      count += runs.length;
      db.prepare(`UPDATE pipeline_connectors SET last_sync_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL WHERE id = ?`).run(r.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${PROVIDER_NAME[r.provider]}: ${msg}`);
      db.prepare(`UPDATE pipeline_connectors SET last_sync_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = ? WHERE id = ?`).run(msg, r.id);
    }
  }
  return { runs: count, errors };
}

// ------------------------------------------------------------------ reading

export interface PipelineSubject {
  type: "release" | "pr";
  repositoryId: number;
  ref: number; // release id or PR number
  assessment: Pick<Assessment, "attributed">;
}

/** The commits a change is made of: a PR's head (and merge) commit; a release's commits and merge commits. */
export function subjectShas(db: DatabaseSync, s: PipelineSubject): string[] {
  const out = new Set<string>();
  const add = (v: string | null | undefined) => v && out.add(v.toLowerCase());
  if (s.type === "pr") {
    add((db.prepare(`SELECT head_sha FROM pr_assessments WHERE repository_id = ? AND number = ?`).get(s.repositoryId, s.ref) as unknown as { head_sha: string | null } | undefined)?.head_sha);
    add((db.prepare(`SELECT merge_commit_sha FROM pull_requests WHERE repository_id = ? AND number = ?`).get(s.repositoryId, s.ref) as unknown as { merge_commit_sha: string | null } | undefined)?.merge_commit_sha);
  } else {
    for (const c of s.assessment.attributed?.commits ?? []) add(c);
    const pulls = s.assessment.attributed?.pulls ?? [];
    if (pulls.length) for (const p of db.prepare(`SELECT merge_commit_sha FROM pull_requests WHERE repository_id = ? AND number IN (${pulls.map(() => "?").join(",")})`).all(s.repositoryId, ...pulls) as unknown as { merge_commit_sha: string | null }[]) add(p.merge_commit_sha);
  }
  return [...out];
}

interface RunRow {
  provider: PipelineProvider;
  run_id: string;
  tool: string;
  kind: PipelineRun["kind"];
  pipeline: string;
  status: PipelineRun["status"];
  commit_sha: string;
  branch: string | null;
  environment: string | null;
  stages: string;
  url: string;
  started_at: string | null;
  finished_at: string | null;
}

export function runsForShas(db: DatabaseSync, userId: number, shas: string[]): PipelineRun[] {
  if (!shas.length) return [];
  const out: PipelineRun[] = [];
  for (let i = 0; i < shas.length; i += 400) {
    const batch = shas.slice(i, i + 400);
    const rs = db.prepare(`SELECT * FROM pipeline_runs WHERE user_id = ? AND commit_sha IN (${batch.map(() => "?").join(",")})`).all(userId, ...batch) as unknown as RunRow[];
    for (const r of rs) {
      let stages: Stage[] = [];
      try {
        stages = JSON.parse(r.stages);
      } catch {
        /* keep empty */
      }
      out.push({ provider: r.provider, runId: r.run_id, tool: r.tool, kind: r.kind, pipeline: r.pipeline, status: r.status, commitSha: r.commit_sha, branch: r.branch, environment: r.environment, stages, url: r.url, startedAt: r.started_at, finishedAt: r.finished_at });
    }
  }
  return out;
}

/** CI/CD runs for a release or pull request, from the cache (no network). */
export function changePipelines(db: DatabaseSync, userId: number, s: PipelineSubject): ChangePipelines {
  const shas = subjectShas(db, s);
  return {
    ...summarize(runsForShas(db, userId, shas)),
    sources: [PROVIDER_NAME.github, ...rows(db, userId).map((r) => PROVIDER_NAME[r.provider])],
    commits: shas.length,
  };
}

/** For the policy and methodology checks. */
export function pipelineGateOf(p: PipelineSummary): { runs: number; passed: number; failed: number; running: number } {
  return { runs: p.latest.length, passed: p.succeeded, failed: p.failed, running: p.running };
}
