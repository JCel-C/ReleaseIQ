import type { DatabaseSync } from "node:sqlite";
import { alertWebhook, webhookKind, type WebhookKind } from "./alerts";
import { checkStates, monitorRuntime, type CheckState } from "./checks";
import { listErrorGroups, recentErrorCount, type ErrorGroup } from "./errors";

export interface MonitoringStatus {
  alerts: { configured: boolean; kind: WebhookKind | null };
  heartbeat: { configured: boolean; lastAt: string | null; lastOk: boolean | null };
  lastRunAt: string | null;
  checks: CheckState[];
  errors: ErrorGroup[];
  errorsLastHour: number;
}

/** Everything the platform console shows about monitoring (no secrets: webhook URLs are never returned). */
export function monitoringStatus(db: DatabaseSync, now = Date.now()): MonitoringStatus {
  const hook = alertWebhook();
  return {
    alerts: { configured: Boolean(hook), kind: hook ? webhookKind(hook) : null },
    heartbeat: { configured: Boolean(process.env.HEARTBEAT_URL?.trim()), lastAt: monitorRuntime.lastHeartbeatAt, lastOk: monitorRuntime.lastHeartbeatOk },
    lastRunAt: monitorRuntime.lastRunAt,
    checks: checkStates(db),
    errors: listErrorGroups(db, { limit: 30 }),
    errorsLastHour: recentErrorCount(db, 60, now),
  };
}
