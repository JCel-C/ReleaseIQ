import { getDb } from "@/lib/db";
import { publicUrl, publicUrlSource } from "@/lib/live/publicUrl";
import { schedulerState } from "@/lib/live/scheduler";
import { webhookSecret } from "@/lib/live/webhooks";
import { assistantConfig } from "@/lib/assistant/client";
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
  return Response.json(
    {
      ok: db === "ok",
      db,
      publicUrl: publicUrl(),
      publicUrlSource: publicUrlSource(),
      oauthCallback: `${publicUrl()}/api/auth/github/callback`,
      githubOAuthConfigured: githubConfig().configured,
      webhookSecretConfigured: Boolean(webhookSecret()),
      assistantConfigured: assistantConfig().configured,
      scheduler: { started: s.started, intervalSeconds: s.interval, lastSyncAt: s.lastSyncAt },
      time: new Date().toISOString(),
    },
    { status: db === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
