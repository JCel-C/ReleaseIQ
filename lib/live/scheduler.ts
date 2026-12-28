import { backupDue, backupIntervalHours, runBackup } from "../backup";
import { getDb } from "../db";
import { runMonitoring } from "../monitoring/checks";
import { runDueDeletions } from "../privacy";
import { reviewAllPending } from "../deployments";
import { publicUrl, refreshPublicUrl } from "./publicUrl";
import { notifyStoppedSyncs } from "./syncHealth";
import { ensureAllWebhooks, pruneSyncRuns, syncRepository } from "./sync";

/**
 * Background services started once per server (instrumentation.ts):
 *  - discover the tunnel's public URL and (re)point every repository webhook at it
 *  - safety-net sync of every connected repository every SYNC_INTERVAL_SECONDS (default 120)
 *  - encrypted database backup every BACKUP_INTERVAL_HOURS (default 24; lib/backup)
 *  - health checks, alerts and the heartbeat every MONITOR_INTERVAL_SECONDS (default 300; lib/monitoring)
 *  - organisation deletions whose grace period is over, every 15 minutes (lib/privacy)
 *  - deployments waiting for Release Steward, re-checked every 2 minutes (lib/deployments)
 */
const g = globalThis as unknown as { __releaseiqScheduler?: { started: boolean; lastSyncAt: string | null; lastUrl: string | null } };
const state = (g.__releaseiqScheduler ??= { started: false, lastSyncAt: null, lastUrl: null });

export const schedulerState = () => ({ ...state, interval: syncInterval(), publicUrl: publicUrl() });
const syncInterval = () => Math.max(30, Number(process.env.SYNC_INTERVAL_SECONDS ?? 120));

export function startLiveServices() {
  if (state.started || process.env.RELEASEIQ_DISABLE_SCHEDULER === "true") return;
  state.started = true;
  const log = (m: string) => console.log(`[releaseiq] ${m}`);

  const checkUrl = async () => {
    const changed = await refreshPublicUrl();
    const url = publicUrl();
    if (changed || (url.startsWith("https://") && state.lastUrl !== url)) {
      state.lastUrl = url;
      log(`public URL: ${url}`);
      log(`GitHub OAuth callback: ${url}/api/auth/github/callback`);
      try {
        for (const r of await ensureAllWebhooks()) log(`webhook ${r.repository}: ${r.status}${r.error ? ` (${r.error})` : ""}`);
      } catch (e) {
        log(`webhook registration failed: ${e instanceof Error ? e.message : e}`);
      }
    }
  };

  let syncing = false;
  const syncAll = async () => {
    if (syncing) return;
    syncing = true;
    try {
      const db = getDb();
      const ids = (db.prepare(`SELECT id FROM repositories ORDER BY id`).all() as unknown as { id: number }[]).map((r) => r.id);
      for (const id of ids) {
        const s = await syncRepository(id, { reason: "schedule" });
        if (s.status === "failed") log(`sync repo ${id} failed: ${s.error}`);
      }
      pruneSyncRuns(db);
      const told = await notifyStoppedSyncs(db);
      if (told.errors.length) log(`sync-stopped email failed: ${told.errors.join("; ")}`);
      state.lastSyncAt = new Date().toISOString();
    } catch (e) {
      log(`scheduled sync error: ${e instanceof Error ? e.message : e}`);
    } finally {
      syncing = false;
    }
  };

  const backupIfDue = () => {
    try {
      if (!backupDue()) return;
      const b = runBackup(getDb(), { reason: "schedule" });
      log(`backup ${b.file} (${Math.round(b.bytes / 1024)} KB${b.pruned.length ? `, removed ${b.pruned.length} old` : ""})`);
    } catch (e) {
      log(`backup failed: ${e instanceof Error ? e.message : e}`);
    }
  };

  setTimeout(checkUrl, 2_000);
  setInterval(checkUrl, 30_000).unref();
  setTimeout(syncAll, 15_000);
  setInterval(syncAll, syncInterval() * 1000).unref();
  let monitoring = false;
  const monitor = async () => {
    if (monitoring) return;
    monitoring = true;
    try {
      await runMonitoring(getDb());
    } catch (e) {
      log(`monitoring error: ${e instanceof Error ? e.message : e}`);
    } finally {
      monitoring = false;
    }
  };
  const monitorEvery = Math.max(60, Number(process.env.MONITOR_INTERVAL_SECONDS ?? 300) || 300);
  setTimeout(monitor, 90_000); // after the tunnel URL is known and the first sync ran
  setInterval(monitor, monitorEvery * 1000).unref();

  let deleting = false;
  const deleteDue = async () => {
    if (deleting) return;
    deleting = true;
    try {
      for (const d of await runDueDeletions(getDb())) log(`organisation #${d.orgId} deleted (${d.auditErased} audit events erased${d.warnings.length ? `; ${d.warnings.join("; ")}` : ""})`);
    } catch (e) {
      log(`organisation deletion failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      deleting = false;
    }
  };
  // Deployments waiting for Release Steward: time-outs and commits that never matched get their answer.
  setInterval(() => void reviewAllPending(getDb()).catch((e) => log(`deployment reviews failed: ${e instanceof Error ? e.message : e}`)), 2 * 60_000).unref();
  setTimeout(deleteDue, 120_000);
  setInterval(deleteDue, 15 * 60_000).unref();

  if (backupIntervalHours() > 0) {
    setTimeout(backupIfDue, 60_000); // shortly after start, if the last backup is old enough
    setInterval(backupIfDue, 15 * 60_000).unref(); // checks often, backs up once per interval
  }
  log(`live services started (sync every ${syncInterval()}s, backups ${backupIntervalHours() > 0 ? `every ${backupIntervalHours()}h` : "off"})`);
}
