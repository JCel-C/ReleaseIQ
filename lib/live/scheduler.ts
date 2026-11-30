import { getDb } from "../db";
import { publicUrl, refreshPublicUrl } from "./publicUrl";
import { ensureAllWebhooks, pruneSyncRuns, syncRepository } from "./sync";

/**
 * Background services started once per server (instrumentation.ts):
 *  - discover the tunnel's public URL and (re)point every repository webhook at it
 *  - safety-net sync of every connected repository every SYNC_INTERVAL_SECONDS (default 120)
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
      state.lastSyncAt = new Date().toISOString();
    } catch (e) {
      log(`scheduled sync error: ${e instanceof Error ? e.message : e}`);
    } finally {
      syncing = false;
    }
  };

  setTimeout(checkUrl, 2_000);
  setInterval(checkUrl, 30_000).unref();
  setTimeout(syncAll, 15_000);
  setInterval(syncAll, syncInterval() * 1000).unref();
  log(`live services started (sync every ${syncInterval()}s)`);
}
