import { backupStatus } from "@/lib/backup";
import { getDb } from "@/lib/db";
import { publicUrl, publicUrlSource } from "@/lib/live/publicUrl";
import { schedulerState } from "@/lib/live/scheduler";
import { webhookSecret } from "@/lib/live/webhooks";
import { githubConfig } from "@/lib/server/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/health → liveness + deployment facts (no secrets). Used by Docker and start.ps1.
export async function GET() {
  let db = "ok";
  try {
    getDb().prepare("SELECT 1").get();
  } catch (e) {
    db = e instanceof Error ? e.message : "error";
  }
  const s = schedulerState();
  let backup: { scheduled: boolean; count: number; lastAt: string | null; stale: boolean; failing: boolean } | null = null;
  try {
    const b = backupStatus();
    backup = { scheduled: b.intervalHours > 0, count: b.count, lastAt: b.last?.createdAt ?? null, stale: b.stale, failing: Boolean(b.lastError) };
  } catch {
    backup = null;
  }
  return Response.json(
    {
      ok: db === "ok",
      db,
      publicUrl: publicUrl(),
      publicUrlSource: publicUrlSource(),
      oauthCallback: `${publicUrl()}/api/auth/github/callback`,
      githubOAuthConfigured: githubConfig().configured,
      webhookSecretConfigured: Boolean(webhookSecret()),
      scheduler: { started: s.started, intervalSeconds: s.interval, lastSyncAt: s.lastSyncAt },
      backup, // no paths or file names: this endpoint is public
      monitoring: { alertsConfigured: Boolean(process.env.ALERT_WEBHOOK_URL?.trim()), heartbeatConfigured: Boolean(process.env.HEARTBEAT_URL?.trim()) },
      time: new Date().toISOString(),
    },
    { status: db === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
