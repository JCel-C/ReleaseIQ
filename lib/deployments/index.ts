import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { getPolicySettings, governanceFor, listSubjects, type Subject } from "../governance/store";
import { appConfig, installationFor, installationToken } from "../github/app";
import { publish } from "../live/bus";
import { publicUrl } from "../live/publicUrl";
import { DEFAULT_PROTECTION, callbackTarget, decideDeployment, parseCallbackUrl, parseSettings, protects, type MatchedChange, type ProtectionSettings } from "./decide";

export { DEFAULT_PROTECTION, type ProtectionSettings } from "./decide";

/**
 * Deployment protection: a GitHub environment (production, say) waits for Release Steward through the GitHub App's
 * custom deployment protection rule. GitHub sends `deployment_protection_rule`; Release Steward matches the commit to
 * an assessed release or pull request, and answers on the run's callback URL once that change's gate passes
 * (approve) or is blocked (reject). Waiting deployments are re-checked after approvals, policy changes and syncs.
 * Release Steward never deploys anything itself.
 */

export class DeploymentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

// ------------------------------------------------------------------ settings

interface ProtectionRow {
  enabled: number;
  environments: string;
  unknown_changes: "reject" | "approve";
  max_wait_hours: number;
}

export function getProtection(db: DatabaseSync, userId: number): ProtectionSettings {
  const r = db.prepare(`SELECT enabled, environments, unknown_changes, max_wait_hours FROM deployment_protection WHERE user_id = ?`).get(userId) as unknown as ProtectionRow | undefined;
  if (!r) return { ...DEFAULT_PROTECTION, environments: [] };
  let envs: string[] = [];
  try {
    const v = JSON.parse(r.environments);
    envs = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    envs = [];
  }
  return { enabled: r.enabled === 1, environments: envs, unknownChanges: r.unknown_changes === "approve" ? "approve" : "reject", maxWaitHours: r.max_wait_hours };
}

export function saveProtection(db: DatabaseSync, userId: number, actor: string, input: Record<string, unknown>): ProtectionSettings {
  const before = getProtection(db, userId);
  const next = parseSettings(input, before);
  if (typeof next === "string") throw new DeploymentError(next);
  db.prepare(
    `INSERT INTO deployment_protection (user_id, enabled, environments, unknown_changes, max_wait_hours, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, environments = excluded.environments, unknown_changes = excluded.unknown_changes, max_wait_hours = excluded.max_wait_hours, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(userId, next.enabled ? 1 : 0, JSON.stringify(next.environments), next.unknownChanges, next.maxWaitHours, actor);
  const parts: string[] = [];
  if (next.enabled !== before.enabled) parts.push(next.enabled ? "turned on" : "turned off");
  if (next.environments.join("|") !== before.environments.join("|")) parts.push(`environments: ${next.environments.length ? next.environments.join(", ") : "all"}`);
  if (next.unknownChanges !== before.unknownChanges) parts.push(`unmatched commits are ${next.unknownChanges === "approve" ? "allowed" : "rejected"}`);
  if (next.maxWaitHours !== before.maxWaitHours) parts.push(`wait up to ${next.maxWaitHours} h`);
  if (parts.length) {
    audit(db, { userId, actor, action: "deployments.settings", subject: "Deployment protection", summary: `Deployment protection: ${parts.join("; ")}`, details: { before, after: next } });
    publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: `Deployment protection ${parts[0]}` });
  }
  return next;
}

// ------------------------------------------------------------------ reviews

export interface ReviewRow {
  id: number;
  user_id: number;
  repository_id: number;
  installation_id: number;
  environment: string;
  deployment_id: number | null;
  sha: string | null;
  ref: string | null;
  run_id: number;
  callback_url: string;
  status: "waiting" | "approved" | "rejected" | "closed";
  subject_type: "release" | "pr" | null;
  subject_ref: number | null;
  subject_label: string | null;
  reason: string | null;
  requested_at: string;
  decided_at: string | null;
  expires_at: string;
  response_error: string | null;
  attempts: number;
}

export interface ReviewView {
  id: number;
  repository: string;
  environment: string;
  sha: string | null;
  ref: string | null;
  status: ReviewRow["status"];
  change: { label: string; href: string } | null;
  reason: string | null;
  runUrl: string;
  requestedAt: string;
  decidedAt: string | null;
  responseError: string | null;
}

export function listReviews(db: DatabaseSync, userId: number, opts: { limit?: number; subject?: { type: "release" | "pr"; repositoryId: number; ref: number } } = {}): ReviewView[] {
  const where = opts.subject ? ` AND d.subject_type = ? AND d.repository_id = ? AND d.subject_ref = ?` : "";
  const args = opts.subject ? [opts.subject.type, opts.subject.repositoryId, opts.subject.ref] : [];
  const rows = db
    .prepare(`SELECT d.*, r.full_name FROM deployment_reviews d JOIN repositories r ON r.id = d.repository_id WHERE d.user_id = ?${where} ORDER BY d.requested_at DESC, d.id DESC LIMIT ?`)
    .all(userId, ...args, Math.min(opts.limit ?? 25, 200)) as unknown as (ReviewRow & { full_name: string })[];
  return rows.map((r) => ({
    id: r.id,
    repository: r.full_name,
    environment: r.environment,
    sha: r.sha,
    ref: r.ref,
    status: r.status,
    change: r.subject_type && r.subject_label ? { label: r.subject_label, href: r.subject_type === "release" ? `/releases/live-${r.subject_ref}` : `/releases/pr-${r.repository_id}-${r.subject_ref}` } : null,
    reason: r.reason,
    runUrl: `https://github.com/${r.full_name}/actions/runs/${r.run_id}`,
    requestedAt: r.requested_at,
    decidedAt: r.decided_at,
    responseError: r.response_error,
  }));
}

const shortRef = (ref: string | null | undefined) => (ref ?? "").replace(/^refs\/(tags|heads)\//, "");

/** Which assessed change a deployment of this commit/ref is: a release by tag, an open PR's head, a release containing the commit, a merged PR. */
export function matchChange(db: DatabaseSync, userId: number, repositoryId: number, sha: string | null, ref: string | null): Subject | null {
  const subjects = listSubjects(db, userId, { includeClosed: true, repos: [repositoryId] }).filter((s) => s.repositoryId === repositoryId);
  const tag = shortRef(ref);
  const s = (sha ?? "").toLowerCase();
  const byTag = tag ? subjects.find((x) => x.type === "release" && x.label === tag) : undefined;
  if (byTag) return byTag;
  if (!/^[0-9a-f]{40}$/.test(s)) return null;
  const pr = (cond: string) => {
    const row = db.prepare(`SELECT number FROM pr_assessments WHERE repository_id = ? AND ${cond} ORDER BY assessed_at DESC LIMIT 1`).get(repositoryId, s) as unknown as { number: number } | undefined;
    return row ? subjects.find((x) => x.type === "pr" && x.ref === row.number) : undefined;
  };
  const openHead = pr(`state = 'open' AND lower(head_sha) = ?`);
  if (openHead) return openHead;
  const releases = subjects.filter((x) => x.type === "release" && (x.assessment.attributed?.commits ?? []).some((c) => c.toLowerCase() === s)).sort((a, b) => a.at.localeCompare(b.at));
  if (releases.length) return releases[0];
  const merged = db.prepare(`SELECT number FROM pull_requests WHERE repository_id = ? AND merged = 1 AND lower(merge_commit_sha) = ?`).get(repositoryId, s) as unknown as { number: number } | undefined;
  if (merged) {
    const m = subjects.find((x) => x.type === "pr" && x.ref === merged.number);
    if (m) return m;
  }
  return pr(`lower(head_sha) = ?`) ?? null;
}

function describe(db: DatabaseSync, userId: number, s: Subject): MatchedChange {
  const g = governanceFor(db, userId, s, getPolicySettings(db, userId));
  return {
    label: s.label,
    repository: s.repository,
    url: `${publicUrl()}${s.href}`,
    gate: g.gate.status,
    riskScore: s.assessment.risk.score,
    riskLevel: s.assessment.risk.level,
    recommendation: s.assessment.recommendation.decision,
    blocking: g.gate.results.filter((r) => r.outcome === "blocked").map((r) => r.name),
    actions: g.gate.results.filter((r) => r.outcome === "action" || r.outcome === "warning").map((r) => r.name),
    pendingRoles: g.current.filter((a) => a.status === "pending").map((a) => a.role),
  };
}

// ------------------------------------------------------------------ talking to GitHub

/** Answer GitHub on the run's callback URL with an installation token. */
async function respond(installationId: number, callbackUrl: string, environment: string, state: "approved" | "rejected", comment: string): Promise<{ ok: boolean; status: number; error?: string }> {
  const target = callbackTarget(callbackUrl);
  if (!target) return { ok: false, status: 400, error: "Not a GitHub deployment callback URL" };
  try {
    const token = await installationToken(installationId);
    const res = await fetch(target, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Release Steward", "Content-Type": "application/json" },
      body: JSON.stringify({ environment_name: environment, state, comment }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return { ok: true, status: res.status };
    let detail = "";
    try {
      detail = ((await res.json()) as { message?: string }).message ?? "";
    } catch {}
    return { ok: false, status: res.status, error: `GitHub ${res.status}${detail ? `: ${detail}` : ""}` };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

const MAX_ATTEMPTS = 10;
const g = globalThis as unknown as { __riqDeployInFlight?: Set<number> };
const inFlight = (g.__riqDeployInFlight ??= new Set());

/** Re-check one waiting deployment and answer GitHub when the decision is made. */
export async function reviewDeployment(db: DatabaseSync, id: number, now = new Date()): Promise<ReviewRow["status"] | null> {
  if (inFlight.has(id)) return null;
  inFlight.add(id);
  try {
    const row = db.prepare(`SELECT * FROM deployment_reviews WHERE id = ?`).get(id) as unknown as ReviewRow | undefined;
    if (!row || row.status !== "waiting") return row?.status ?? null;
    const settings = getProtection(db, row.user_id);
    const subject = matchChange(db, row.user_id, row.repository_id, row.sha, row.ref);
    const change = subject ? describe(db, row.user_id, subject) : null;
    const waited = Math.max(0, (now.getTime() - Date.parse(row.requested_at)) / 60_000);
    const d = decideDeployment({ settings, environment: row.environment, change, waitedMinutes: waited });
    db.prepare(`UPDATE deployment_reviews SET subject_type = ?, subject_ref = ?, subject_label = ?, reason = ? WHERE id = ?`).run(subject?.type ?? null, subject?.ref ?? null, subject?.label ?? null, d.comment, id);
    if (d.state === "waiting") return "waiting";

    const r = await respond(row.installation_id, row.callback_url, row.environment, d.state, d.comment);
    if (!r.ok) {
      // 4xx other than auth: the run was cancelled, finished or already reviewed. Anything else: try again later.
      const final = (r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 403 && r.status !== 429) || row.attempts + 1 >= MAX_ATTEMPTS;
      db.prepare(`UPDATE deployment_reviews SET attempts = attempts + 1, response_error = ?, status = ?, decided_at = ? WHERE id = ?`).run(r.error ?? "error", final ? "closed" : "waiting", final ? now.toISOString() : null, id);
      if (final) audit(db, { userId: row.user_id, actor: "system", action: "deployment.closed", repositoryId: row.repository_id, subject: `${row.environment} deployment`, summary: `Couldn't answer GitHub for the ${row.environment} deployment (${r.error}); it's no longer waiting`, details: { reviewId: id, runId: row.run_id, error: r.error } });
      return final ? "closed" : "waiting";
    }
    db.prepare(`UPDATE deployment_reviews SET status = ?, decided_at = ?, response_error = NULL, attempts = attempts + 1 WHERE id = ?`).run(d.state, now.toISOString(), id);
    const what = subject ? `${subject.label} to ${row.environment}` : `${(row.sha ?? "").slice(0, 7) || row.ref} to ${row.environment}`;
    audit(db, {
      userId: row.user_id,
      actor: "system",
      action: d.state === "approved" ? "deployment.approved" : "deployment.rejected",
      repositoryId: row.repository_id,
      subject: subject ? `${subject.repository} ${subject.label}` : `${row.environment} deployment`,
      summary: `Deployment of ${what} ${d.state} by Release Steward`,
      details: { reviewId: id, runId: row.run_id, environment: row.environment, sha: row.sha, ref: row.ref, subject: subject ? { type: subject.type, ref: subject.ref } : null, comment: d.comment },
    });
    publish({ userId: row.user_id, repositoryId: row.repository_id, repository: subject?.repository ?? "", type: "governance.changed", title: `Deployment of ${what} ${d.state}`, href: subject?.href });
    return d.state;
  } finally {
    inFlight.delete(id);
  }
}

/** Re-check every waiting deployment of a workspace (after approvals, policy changes, syncs). Never throws. */
export async function reviewPending(db: DatabaseSync, userId: number, now = new Date()): Promise<number> {
  const ids = (db.prepare(`SELECT id FROM deployment_reviews WHERE user_id = ? AND status = 'waiting' ORDER BY id`).all(userId) as unknown as { id: number }[]).map((r) => r.id);
  let decided = 0;
  for (const id of ids) {
    try {
      const s = await reviewDeployment(db, id, now);
      if (s && s !== "waiting") decided++;
    } catch {
      // try again on the next change or scheduler tick
    }
  }
  return decided;
}

/** Scheduler: every workspace's waiting deployments, so time-outs and unmatched commits are answered. */
export async function reviewAllPending(db: DatabaseSync, now = new Date()): Promise<number> {
  const users = (db.prepare(`SELECT DISTINCT user_id FROM deployment_reviews WHERE status = 'waiting'`).all() as unknown as { user_id: number }[]).map((r) => r.user_id);
  let n = 0;
  for (const u of users) n += await reviewPending(db, u, now);
  return n;
}

// ------------------------------------------------------------------ the webhook

export interface ProtectionRuleEvent {
  action?: string;
  environment?: string;
  event?: string;
  deployment_callback_url?: string;
  deployment?: { id?: number; sha?: string; ref?: string } | null;
  repository?: { id?: number; full_name?: string };
  installation?: { id?: number };
}

/**
 * GitHub asks whether a deployment may proceed. Records a review in the workspace that connected the repository
 * (preferring one where the GitHub App is installed and protection is on) and returns its id for reviewDeployment.
 * A repository no workspace has connected is rejected straight away.
 */
export async function handleProtectionRule(db: DatabaseSync, body: ProtectionRuleEvent, now = new Date()): Promise<{ reviewId: number | null; repositoryId?: number; ignored?: string }> {
  if (body.action !== "requested") return { reviewId: null, ignored: `action ${body.action ?? "missing"}` };
  const installationId = body.installation?.id;
  const fullName = body.repository?.full_name ?? "";
  const environment = typeof body.environment === "string" ? body.environment.slice(0, 100) : "";
  const runId = parseCallbackUrl(body.deployment_callback_url, fullName);
  if (!installationId || !environment || !runId || !body.repository?.id) return { reviewId: null, ignored: "incomplete event" };
  const callbackUrl = body.deployment_callback_url!;

  const repos = db.prepare(`SELECT id, user_id, full_name FROM repositories WHERE github_id = ? ORDER BY id`).all(body.repository.id) as unknown as { id: number; user_id: number; full_name: string }[];
  if (!repos.length) {
    await respond(installationId, callbackUrl, environment, "rejected", `${fullName} isn't connected to a Release Steward workspace, so Release Steward can't check this deployment. Connect the repository, or remove Release Steward from this environment's protection rules.`);
    return { reviewId: null, ignored: "repository not connected" };
  }
  const viaApp = appConfig().configured ? repos.filter((r) => installationFor(db, r.user_id, r.full_name)?.installation_id === installationId) : [];
  const pool = viaApp.length ? viaApp : repos;
  const repo = pool.find((r) => protects(getProtection(db, r.user_id), environment)) ?? pool[0];

  const sha = typeof body.deployment?.sha === "string" && /^[0-9a-f]{40}$/i.test(body.deployment.sha) ? body.deployment.sha.toLowerCase() : null;
  const ref = typeof body.deployment?.ref === "string" ? body.deployment.ref.slice(0, 255) : null;
  const settings = getProtection(db, repo.user_id);
  const expires = new Date(now.getTime() + settings.maxWaitHours * 3600_000).toISOString();
  const res = db
    .prepare(
      `INSERT INTO deployment_reviews (user_id, repository_id, installation_id, environment, deployment_id, sha, ref, run_id, callback_url, requested_at, expires_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(run_id, environment) DO NOTHING`,
    )
    .run(repo.user_id, repo.id, installationId, environment, typeof body.deployment?.id === "number" ? body.deployment.id : null, sha, ref, runId, callbackUrl, now.toISOString(), expires);
  if (!res.changes) return { reviewId: null, ignored: "already recorded" };
  const id = Number(res.lastInsertRowid);
  audit(db, { userId: repo.user_id, actor: "github", action: "deployment.requested", repositoryId: repo.id, subject: `${repo.full_name} → ${environment}`, summary: `GitHub asked Release Steward to approve a deployment of ${ref ?? sha?.slice(0, 7) ?? "a commit"} to ${environment}`, details: { reviewId: id, runId, sha, ref, event: body.event ?? null } });
  return { reviewId: id, repositoryId: repo.id };
}
