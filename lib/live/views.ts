import type { DatabaseSync } from "node:sqlite";
import type { Assessment } from "../engine/types";

/**
 * Read models for the live screens (Dashboard, Releases, Analytics, Release Details).
 * Everything comes from the local DB the ingestion keeps current: release assessments,
 * open-PR candidates, outcomes and explanations. Pure SQL + light shaping, no GitHub calls.
 */

export type Level = "Low" | "Medium" | "High" | "Critical";

export interface LiveItem {
  key: string;
  href: string;
  kind: "release" | "pr";
  repositoryId: number;
  repository: string;
  service: string;
  label: string; // tag or "PR #12"
  title: string | null;
  author: string | null;
  at: string;
  risk: number;
  level: Level;
  confidence: number | null;
  decision: string;
  conditions: number;
  driver: string | null;
  status: string;
  url: string;
}

const BAD = new Set(["hotfixed", "rolled_back", "incident", "degraded"]);
const OUTCOME_LABEL: Record<string, string> = { success: "Succeeded", degraded: "Degraded", hotfixed: "Hotfixed", rolled_back: "Rolled back", incident: "Incident", not_deployed: "Not deployed" };

export const hasLiveData = (db: DatabaseSync, userId: number) =>
  Boolean(db.prepare(`SELECT 1 FROM repositories WHERE user_id = ? LIMIT 1`).get(userId));

/** Repositories a screen is narrowed to (the top-bar picker); null = all of the workspace's repositories. */
export type RepoScope = number[] | null;
/** SQL fragment " AND col IN (…)" for a scope, with its arguments. */
export function scopeSql(col: string, scope: RepoScope | undefined): { sql: string; args: number[] } {
  if (!scope) return { sql: "", args: [] };
  if (!scope.length) return { sql: " AND 0", args: [] };
  return { sql: ` AND ${col} IN (${scope.map(() => "?").join(",")})`, args: scope };
}

export function repositoriesOf(db: DatabaseSync, userId: number) {
  return db.prepare(`SELECT id, full_name, name, last_synced_at FROM repositories WHERE user_id = ? ORDER BY full_name`).all(userId) as unknown as { id: number; full_name: string; name: string; last_synced_at: string | null }[];
}

export function releaseItems(db: DatabaseSync, userId: number, limit = 200, scope?: RepoScope): LiveItem[] {
  const sc = scopeSql("rp.id", scope);
  const rows = db
    .prepare(
      `SELECT a.id AS assessment_id, a.release_id, a.repository_id, rp.full_name, rp.name AS service, r.tag_name, r.name, r.html_url, r.author_login,
              COALESCE(r.published_at, r.created_at) AS at, a.risk_score, a.risk_level, a.confidence_score, a.recommendation, a.conditions, o.status AS outcome
       FROM release_assessments a JOIN releases r ON r.id = a.release_id JOIN repositories rp ON rp.id = a.repository_id
       LEFT JOIN release_outcomes o ON o.release_id = a.release_id
       WHERE rp.user_id = ?${sc.sql} ORDER BY at DESC LIMIT ?`,
    )
    .all(userId, ...sc.args, limit) as unknown as {
    assessment_id: number; release_id: number; repository_id: number; full_name: string; service: string; tag_name: string; name: string | null; html_url: string;
    author_login: string | null; at: string; risk_score: number; risk_level: Level; confidence_score: number; recommendation: string; conditions: string; outcome: string | null;
  }[];
  const drivers = topDrivers(db, rows.map((r) => r.assessment_id));
  return rows.map((r) => ({
    key: `r${r.release_id}`,
    href: `/releases/live-${r.release_id}`,
    kind: "release",
    repositoryId: r.repository_id,
    repository: r.full_name,
    service: r.service,
    label: r.tag_name,
    title: r.name && r.name !== r.tag_name ? r.name : null,
    author: r.author_login,
    at: r.at,
    risk: r.risk_score,
    level: r.risk_level,
    confidence: r.confidence_score,
    decision: r.recommendation,
    conditions: safeLen(r.conditions),
    driver: drivers.get(r.assessment_id) ?? null,
    status: r.outcome ? OUTCOME_LABEL[r.outcome] ?? r.outcome : "Released",
    url: r.html_url,
  }));
}

export function prItems(db: DatabaseSync, userId: number, state: "open" | "all" = "open", scope?: RepoScope): LiveItem[] {
  const sc = scopeSql("rp.id", scope);
  const rows = db
    .prepare(
      `SELECT p.*, rp.full_name, rp.name AS service FROM pr_assessments p JOIN repositories rp ON rp.id = p.repository_id
       WHERE rp.user_id = ?${sc.sql} ${state === "open" ? "AND p.state = 'open'" : ""} ORDER BY p.risk_score DESC, p.assessed_at DESC`,
    )
    .all(userId, ...sc.args) as unknown as {
    repository_id: number; number: number; title: string; author_login: string | null; html_url: string; state: string; pr_updated_at: string;
    risk_score: number; risk_level: Level; decision: string; content: string; full_name: string; service: string; assessed_at: string;
  }[];
  return rows.map((r) => {
    const a = parseAssessment(r.content);
    return {
      key: `p${r.repository_id}-${r.number}`,
      href: `/releases/pr-${r.repository_id}-${r.number}`,
      kind: "pr",
      repositoryId: r.repository_id,
      repository: r.full_name,
      service: r.service,
      label: `PR #${r.number}`,
      title: r.title,
      author: r.author_login,
      at: r.pr_updated_at,
      risk: r.risk_score,
      level: r.risk_level,
      confidence: a?.confidence.score ?? null,
      decision: r.decision,
      conditions: a?.recommendation.conditions.length ?? 0,
      driver: a?.narrative.riskContributors[0]?.factor ?? null,
      status: r.state === "open" ? "Open PR" : r.state === "merged" ? "Merged" : "Closed",
      url: r.html_url,
    };
  });
}

function topDrivers(db: DatabaseSync, assessmentIds: number[]) {
  const out = new Map<number, string>();
  if (!assessmentIds.length) return out;
  const rows = db
    .prepare(`SELECT assessment_id, label, points FROM assessment_explanations WHERE dimension = 'risk' AND points > 0 AND assessment_id IN (${assessmentIds.map(() => "?").join(",")}) ORDER BY points DESC, position`)
    .all(...assessmentIds) as unknown as { assessment_id: number; label: string }[];
  for (const r of rows) if (!out.has(r.assessment_id)) out.set(r.assessment_id, r.label);
  return out;
}

const safeLen = (json: string) => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return 0;
  }
};
const parseAssessment = (json: string): Assessment | null => {
  try {
    return JSON.parse(json) as Assessment;
  } catch {
    return null;
  }
};

// ------------------------------------------------------------------ weekly series

export function weekStart(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export function lastWeeks(n: number, now = new Date()): string[] {
  const start = new Date(weekStart(now.toISOString()));
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() - (n - 1 - i) * 7);
    return d.toISOString().slice(0, 10);
  });
}

const weekLabel = (w: string) => new Date(`${w}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export interface Overview {
  repositories: number;
  openPrs: LiveItem[];
  recentReleases: LiveItem[];
  pipeline: LiveItem[];
  kpis: {
    releasesThisWeek: number;
    releasesLastWeek: number;
    avgOpenRisk: number | null;
    awaitingDecision: number;
    changeFailureRate: number | null;
    outcomesRecorded: number;
  };
  distribution: Record<Level, number>;
  weekly: { labels: string[]; releases: number[]; avgRisk: number[] };
  lastActivityAt: string | null;
}

export function overview(db: DatabaseSync, userId: number, now = new Date(), repos?: RepoScope): Overview {
  const releases = releaseItems(db, userId, 200, repos);
  const prs = prItems(db, userId, "open", repos);
  const sc = scopeSql("r.id", repos);
  const sc2 = scopeSql("id", repos);
  const weeks = lastWeeks(12, now);
  const byWeek = new Map(weeks.map((w) => [w, [] as LiveItem[]]));
  for (const r of releases) byWeek.get(weekStart(r.at))?.push(r);
  const thisWeek = byWeek.get(weeks.at(-1)!)!.length;
  const lastWeek = byWeek.get(weeks.at(-2)!)!.length;
  let carry = 0;
  const avgRisk = weeks.map((w) => {
    const list = byWeek.get(w)!;
    if (list.length) carry = Math.round(list.reduce((s, x) => s + x.risk, 0) / list.length);
    return carry;
  });
  const outcomes = releases.filter((r) => r.status !== "Released" && r.status !== "Not deployed");
  const bad = outcomes.filter((r) => BAD.has(Object.entries(OUTCOME_LABEL).find(([, v]) => v === r.status)?.[0] ?? ""));
  const scope = prs.length ? prs : releases.slice(0, 10);
  const distribution: Record<Level, number> = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  for (const x of [...prs, ...releases.slice(0, 20)]) distribution[x.level]++;
  const pipeline = [...prs, ...releases.slice(0, 15)];
  const lastActivity = db
    .prepare(`SELECT MAX(t) AS t FROM (SELECT MAX(assessed_at) AS t FROM pr_assessments p JOIN repositories r ON r.id = p.repository_id WHERE r.user_id = ?${sc.sql} UNION ALL SELECT MAX(last_synced_at) FROM repositories WHERE user_id = ?${sc2.sql})`)
    .get(userId, ...sc.args, userId, ...sc2.args) as unknown as { t: string | null };
  return {
    repositories: repos ? repositoriesOf(db, userId).filter((r) => repos.includes(r.id)).length : repositoriesOf(db, userId).length,
    openPrs: prs,
    recentReleases: releases.slice(0, 15),
    pipeline,
    kpis: {
      releasesThisWeek: thisWeek,
      releasesLastWeek: lastWeek,
      avgOpenRisk: scope.length ? Math.round(scope.reduce((s, x) => s + x.risk, 0) / scope.length) : null,
      awaitingDecision: prs.filter((p) => p.decision !== "Approve").length,
      changeFailureRate: outcomes.length ? Math.round((bad.length / outcomes.length) * 1000) / 10 : null,
      outcomesRecorded: outcomes.length,
    },
    distribution,
    weekly: { labels: weeks.map(weekLabel), releases: weeks.map((w) => byWeek.get(w)!.length), avgRisk },
    lastActivityAt: lastActivity?.t ?? null,
  };
}

export interface AnalyticsData {
  labels: string[];
  avgRisk: number[];
  maxRisk: number[];
  decisions: { name: string; data: number[] }[];
  drivers: { label: string; value: number }[];
  byRepository: { label: string; value: number }[];
  outcomes: { label: string; value: number }[];
  totals: { releases: number; assessedPrs: number; avgRisk: number | null; blocked: number; changeFailureRate: number | null };
}

export function analytics(db: DatabaseSync, userId: number, now = new Date(), scope?: RepoScope): AnalyticsData {
  const releases = releaseItems(db, userId, 1000, scope);
  const prsAll = prItems(db, userId, "all", scope);
  const sc = scopeSql("r.id", scope);
  const weeks = lastWeeks(12, now);
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const sum = weeks.map(() => 0), cnt = weeks.map(() => 0), max = weeks.map(() => 0);
  const DECISIONS = ["Approve", "Approve with conditions", "Delay", "Block"];
  const dec = DECISIONS.map((name) => ({ name, data: weeks.map(() => 0) }));
  for (const r of [...releases, ...prsAll]) {
    const i = idx.get(weekStart(r.at));
    if (i === undefined) continue;
    sum[i] += r.risk; cnt[i]++; max[i] = Math.max(max[i], r.risk);
    const d = dec.find((x) => x.name === r.decision);
    if (d) d.data[i]++;
  }
  const drivers = db
    .prepare(
      `SELECT e.label, ROUND(SUM(e.points)) AS value FROM assessment_explanations e JOIN release_assessments a ON a.id = e.assessment_id JOIN repositories r ON r.id = a.repository_id
       WHERE r.user_id = ?${sc.sql} AND e.dimension = 'risk' AND e.points > 0 GROUP BY e.label ORDER BY value DESC LIMIT 8`,
    )
    .all(userId, ...sc.args) as unknown as { label: string; value: number }[];
  const repoMap = new Map<string, { s: number; n: number }>();
  for (const r of releases) {
    const v = repoMap.get(r.service) ?? { s: 0, n: 0 };
    v.s += r.risk; v.n++;
    repoMap.set(r.service, v);
  }
  const outcomeCounts = new Map<string, number>();
  for (const r of releases) if (r.status !== "Released") outcomeCounts.set(r.status, (outcomeCounts.get(r.status) ?? 0) + 1);
  const recorded = releases.filter((r) => r.status !== "Released" && r.status !== "Not deployed");
  const badCount = recorded.filter((r) => ["Hotfixed", "Rolled back", "Incident", "Degraded"].includes(r.status)).length;
  const all = [...releases, ...prsAll];
  let carry = 0;
  return {
    labels: weeks.map(weekLabel),
    avgRisk: weeks.map((_, i) => (cnt[i] ? (carry = Math.round(sum[i] / cnt[i])) : carry)),
    maxRisk: max,
    decisions: dec,
    drivers: drivers.map((d) => ({ label: d.label, value: Number(d.value) })),
    byRepository: [...repoMap].map(([label, v]) => ({ label, value: Math.round(v.s / v.n) })).sort((a, b) => b.value - a.value).slice(0, 8),
    outcomes: [...outcomeCounts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
    totals: {
      releases: releases.length,
      assessedPrs: prsAll.length,
      avgRisk: all.length ? Math.round(all.reduce((s, x) => s + x.risk, 0) / all.length) : null,
      blocked: all.filter((x) => x.decision === "Block").length,
      changeFailureRate: recorded.length ? Math.round((badCount / recorded.length) * 1000) / 10 : null,
    },
  };
}

// ------------------------------------------------------------------ detail

export interface LiveDetail {
  kind: "release" | "pr";
  assessment: Assessment;
  repository: string;
  repositoryId: number;
  service: string;
  releaseId?: number;
  prNumber?: number;
  url: string;
  at: string;
  status: string;
  assessedAt: string;
  author: string | null;
}

/** Resolve a live slug: "live-<releaseId>" or "pr-<repositoryId>-<number>", scoped to the user. */
export function liveDetail(db: DatabaseSync, userId: number, slug: string, loadRelease: (repoId: number, releaseId: number) => { assessment: Assessment; createdAt: string } | null): LiveDetail | null {
  let m = slug.match(/^live-(\d+)$/);
  if (m) {
    const releaseId = Number(m[1]);
    const row = db
      .prepare(`SELECT r.repository_id, r.html_url, r.author_login, COALESCE(r.published_at, r.created_at) AS at, rp.full_name, rp.name, o.status AS outcome FROM releases r JOIN repositories rp ON rp.id = r.repository_id LEFT JOIN release_outcomes o ON o.release_id = r.id WHERE r.id = ? AND rp.user_id = ?`)
      .get(releaseId, userId) as unknown as { repository_id: number; html_url: string; author_login: string | null; at: string; full_name: string; name: string; outcome: string | null } | undefined;
    if (!row) return null;
    const doc = loadRelease(row.repository_id, releaseId);
    if (!doc) return null;
    return { kind: "release", assessment: doc.assessment, repository: row.full_name, repositoryId: row.repository_id, service: row.name, releaseId, url: row.html_url, at: row.at, status: row.outcome ? OUTCOME_LABEL[row.outcome] ?? row.outcome : "Released", assessedAt: doc.createdAt, author: row.author_login };
  }
  m = slug.match(/^pr-(\d+)-(\d+)$/);
  if (m) {
    const row = db
      .prepare(`SELECT p.*, rp.full_name, rp.name AS service FROM pr_assessments p JOIN repositories rp ON rp.id = p.repository_id WHERE p.repository_id = ? AND p.number = ? AND rp.user_id = ?`)
      .get(Number(m[1]), Number(m[2]), userId) as unknown as { repository_id: number; number: number; html_url: string; pr_updated_at: string; state: string; content: string; full_name: string; service: string; assessed_at: string; author_login: string | null } | undefined;
    const a = row && parseAssessment(row.content);
    if (!row || !a) return null;
    return { kind: "pr", assessment: a, repository: row.full_name, repositoryId: row.repository_id, service: row.service, prNumber: row.number, url: row.html_url, at: row.pr_updated_at, status: row.state === "open" ? "Open PR" : row.state === "merged" ? "Merged" : "Closed", assessedAt: row.assessed_at, author: row.author_login };
  }
  return null;
}
