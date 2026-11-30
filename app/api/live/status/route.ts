import { getDb } from "@/lib/db";
import { listRepositories } from "@/lib/db/queries";
import { publicUrl, publicUrlSource } from "@/lib/live/publicUrl";
import { schedulerState } from "@/lib/live/scheduler";
import { ensureAllWebhooks } from "@/lib/live/sync";
import { webhookSecret, webhookStatusFor } from "@/lib/live/webhooks";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/live/status → public URL, scheduler, and the webhook state of each connected repository
export const GET = withUser(async (user) => {
  const db = getDb();
  return json({
    publicUrl: publicUrl(),
    publicUrlSource: publicUrlSource(),
    oauthCallback: `${publicUrl()}/api/auth/github/callback`,
    webhookSecretConfigured: Boolean(webhookSecret()),
    scheduler: schedulerState(),
    repositories: listRepositories(db, user.id).map((r) => ({ id: r.id, fullName: r.full_name, lastSyncedAt: r.last_synced_at, webhook: webhookStatusFor(db, r.id) ?? null })),
  });
});

// POST /api/live/status → re-register webhooks on every repository (after the public URL changed)
export const POST = withUser(async (user) => json({ webhooks: await ensureAllWebhooks(getDb(), user.id) }));
