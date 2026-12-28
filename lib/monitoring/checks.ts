import type { DatabaseSync } from "node:sqlite";
import { backupStatus } from "../backup";
import { publicUrl } from "../live/publicUrl";
import { sendAlert, type Severity } from "./alerts";
import { consoleUrl } from "./capture";
import { pruneErrors, recentErrorCount } from "./errors";

/**
 * Health checks, run every few minutes by the scheduler. Each check is ok or failing; an alert goes
 * out when one starts failing (after `failAfter` failures in a row, to ignore blips) and again
 * when it recovers. The heartbeat (HEARTBEAT_URL) is the opposite: an outside service expects a
 * ping every 5 minutes and alerts when it stops, which covers the PC being off or the app crashing.
 */
export interface CheckResult {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  severity: Exclude<Severity, "resolved" | "info">;
  failAfter?: number;
}

export interface CheckState {
  key: string;
  state: "ok" | "failing";
  detail: string | null;
  changedAt: string;
  alertedAt: string | null;
}

type Fetch = typeof fetch;

/** Can the world reach us? Calls our own public URL through the tunnel. */
export async function checkTunnel(f: Fetch = fetch): Promise<CheckResult | null> {
  const url = publicUrl();
  if (!url.startsWith("https://")) return null; // no public URL to check (local only)
  try {
    const res = await f(`${url}/api/health`, { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Release Steward self-check" } });
    return { key: "tunnel", label: "Public URL", ok: res.ok, detail: res.ok ? `${url} answers` : `${url} answered ${res.status}`, severity: "critical", failAfter: 2 };
  } catch (e) {
    return { key: "tunnel", label: "Public URL", ok: false, detail: `${url} can't be reached (${e instanceof Error ? e.message : e}). Is the Cloudflare tunnel connected?`, severity: "critical", failAfter: 2 };
  }
}

export function checkBackup(now = Date.now()): CheckResult | null {
  const b = backupStatus(now);
  if (b.intervalHours <= 0) return null;
  if (b.lastError) return { key: "backup", label: "Backups", ok: false, detail: `The last backup failed: ${b.lastError}`, severity: "critical" };
  if (b.stale) return { key: "backup", label: "Backups", ok: false, detail: b.last ? `No backup since ${b.last.createdAt}` : "No backups yet", severity: "critical" };
  return { key: "backup", label: "Backups", ok: true, detail: `Last backup ${b.last?.createdAt}`, severity: "critical" };
}

/** A sync that failed because the customer's GitHub access ended: only they can fix it, so it isn't a platform failure. */
export const needsReconnect = (error: string | null) => Boolean(error && /token is invalid or was revoked|reconnect github|bad credentials|GitHub App API 40[34]|(?<!GitHub App API )\b401\b/i.test(error));

/**
 * Repositories whose last 3 syncs all failed. Failures caused by a customer's revoked or expired GitHub
 * access are listed but don't fail the check (the customer has to reconnect; nothing is wrong with the platform).
 */
export function checkSync(db: DatabaseSync): CheckResult {
  const rows = db
    .prepare(
      `SELECT r.full_name AS name, u.login AS owner, (SELECT GROUP_CONCAT(status) FROM (SELECT status FROM sync_runs s WHERE s.repository_id = r.id AND s.status != 'running' ORDER BY s.id DESC LIMIT 3)) AS recent,
              (SELECT error FROM sync_runs s WHERE s.repository_id = r.id AND s.status = 'failed' ORDER BY s.id DESC LIMIT 1) AS error
       FROM repositories r LEFT JOIN users u ON u.id = r.user_id`,
    )
    .all() as unknown as { name: string; owner: string | null; recent: string | null; error: string | null }[];
  const stuck = rows.filter((r) => r.recent === "failed,failed,failed");
  const reconnect = stuck.filter((r) => needsReconnect(r.error));
  const failing = stuck.filter((r) => !needsReconnect(r.error));
  const syncing = `${rows.length - stuck.length} repositor${rows.length - stuck.length === 1 ? "y" : "ies"} syncing`;
  const owners = [...new Set(reconnect.map((r) => r.owner ?? "unknown"))];
  const reconnectNote = reconnect.length
    ? `${reconnect.length} repositor${reconnect.length === 1 ? "y waits" : "ies wait"} for ${owners.join(", ")} to reconnect GitHub (${reconnect.map((r) => r.name).join(", ")})`
    : "";
  return {
    key: "sync",
    label: "GitHub sync",
    ok: failing.length === 0,
    detail: failing.length
      ? `Sync keeps failing for ${failing.map((r) => `${r.name}${r.error ? ` (${r.error.slice(0, 120)})` : ""}`).join("; ")}${reconnectNote ? `. Also: ${reconnectNote}` : ""}`
      : [syncing, reconnectNote].filter(Boolean).join(" · "),
    severity: "warning",
  };
}

export const errorSpikeThreshold = () => Math.max(1, Number(process.env.ERROR_SPIKE_THRESHOLD ?? 20) || 20);

export function checkErrors(db: DatabaseSync, now = Date.now()): CheckResult {
  const n = recentErrorCount(db, 10, now);
  const limit = errorSpikeThreshold();
  return { key: "errors", label: "Error rate", ok: n < limit, detail: n < limit ? `${n} error${n === 1 ? "" : "s"} in the last 10 minutes` : `${n} errors in the last 10 minutes (alert from ${limit})`, severity: "critical" };
}

type StateRow = { key: string; state: "ok" | "failing"; detail: string | null; changed_at: string; alerted_at: string | null };

/**
 * Apply one result to its stored state and alert on a change. Returns what happened, for tests
 * and logs. Consecutive failures are counted in `detail` until the check counts as failing.
 */
export async function applyCheck(db: DatabaseSync, r: CheckResult, o: { now?: number; fetch?: Fetch } = {}): Promise<"ok" | "still-failing" | "started-failing" | "recovered" | "pending"> {
  const now = o.now ?? Date.now();
  const at = new Date(now).toISOString();
  const key = `check:${r.key}`;
  const prev = db.prepare(`SELECT * FROM monitor_state WHERE key = ?`).get(key) as unknown as StateRow | undefined;
  const upsert = (state: "ok" | "failing", detail: string, changed: boolean, alerted: boolean) =>
    db
      .prepare(
        `INSERT INTO monitor_state (key, state, detail, changed_at, alerted_at) VALUES (?,?,?,?,?)
         ON CONFLICT(key) DO UPDATE SET state = excluded.state, detail = excluded.detail,
           changed_at = CASE WHEN ? THEN excluded.changed_at ELSE monitor_state.changed_at END,
           alerted_at = CASE WHEN ? THEN excluded.alerted_at ELSE monitor_state.alerted_at END`,
      )
      .run(key, state, detail, at, alerted ? at : null, changed ? 1 : 0, alerted ? 1 : 0);

  if (r.ok) {
    if (prev?.state === "failing") {
      upsert("ok", r.detail, true, true);
      await sendAlert(db, { key: `check:${r.key}:recovered`, severity: "resolved", title: `${r.label} recovered`, text: r.detail, url: consoleUrl() }, { now, force: true, fetch: o.fetch });
      return "recovered";
    }
    upsert("ok", r.detail, prev?.state !== "ok", false);
    return "ok";
  }
  if (prev?.state === "failing") {
    upsert("failing", r.detail, false, false);
    return "still-failing";
  }
  // Count failures in a row before declaring it failing
  const needed = r.failAfter ?? 1;
  const streak = (prev?.detail?.startsWith("pending:") ? Number(prev.detail.split(":")[1]) : 0) + 1;
  if (streak < needed) {
    upsert("ok", `pending:${streak}:${r.detail}`, false, false);
    return "pending";
  }
  upsert("failing", r.detail, true, true);
  await sendAlert(db, { key: `check:${r.key}`, severity: r.severity, title: `${r.label} is failing`, text: r.detail, url: consoleUrl() }, { now, force: true, fetch: o.fetch });
  return "started-failing";
}

/** Ping HEARTBEAT_URL (Healthchecks.io, Better Stack, UptimeRobot heartbeat, Cronitor…). */
export async function heartbeat(f: Fetch = fetch): Promise<boolean | null> {
  const url = process.env.HEARTBEAT_URL?.trim();
  if (!url) return null;
  try {
    const res = await f(url, { method: "GET", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Release Steward heartbeat" } });
    return res.ok;
  } catch {
    return false;
  }
}

const g = globalThis as unknown as { __releaseiqMonitor?: { lastRunAt: string | null; lastHeartbeatAt: string | null; lastHeartbeatOk: boolean | null } };
export const monitorRuntime = (g.__releaseiqMonitor ??= { lastRunAt: null, lastHeartbeatAt: null, lastHeartbeatOk: null });

/** One monitoring round: every check, alerts on changes, the heartbeat, housekeeping. */
export async function runMonitoring(db: DatabaseSync, o: { now?: number; fetch?: Fetch } = {}): Promise<CheckResult[]> {
  const now = o.now ?? Date.now();
  const f = o.fetch ?? fetch;
  const results = [await checkTunnel(f), checkBackup(now), checkSync(db), checkErrors(db, now)].filter((r): r is CheckResult => r !== null);
  for (const r of results) await applyCheck(db, r, { now, fetch: f });
  const hb = await heartbeat(f);
  if (hb !== null) {
    monitorRuntime.lastHeartbeatAt = new Date(now).toISOString();
    monitorRuntime.lastHeartbeatOk = hb;
  }
  pruneErrors(db, now);
  monitorRuntime.lastRunAt = new Date(now).toISOString();
  return results;
}

export function checkStates(db: DatabaseSync): CheckState[] {
  const rows = db.prepare(`SELECT * FROM monitor_state WHERE key LIKE 'check:%' ORDER BY key`).all() as unknown as StateRow[];
  return rows.map((r) => ({ key: r.key.slice(6), state: r.state, detail: r.detail?.replace(/^pending:\d+:/, "") ?? null, changedAt: r.changed_at, alertedAt: r.alerted_at }));
}
