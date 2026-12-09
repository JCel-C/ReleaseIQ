import { getDb } from "@/lib/db";
import { DeploymentError, getProtection, listReviews, reviewPending, saveProtection } from "@/lib/deployments";
import { appConfig } from "@/lib/github/app";
import { error, json, withAdmin, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/deployments/protection → settings, whether the GitHub App is set up, recent deployment reviews
export const GET = withUser(async (user) => {
  const db = getDb();
  return json({ settings: getProtection(db, user.id), app: { configured: appConfig().configured, slug: appConfig().slug || null }, reviews: listReviews(db, user.id, { limit: 20 }) });
}, { background: true });

// PUT /api/deployments/protection { enabled?, environments?, unknownChanges?, maxWaitHours? } (admins)
export const PUT = withAdmin(async (user, req: Request) => {
  const db = getDb();
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return error("Send the settings as JSON");
  try {
    const settings = saveProtection(db, user.id, user.login, body);
    void reviewPending(db, user.id).catch(() => undefined); // waiting deployments follow the new settings
    return json({ settings });
  } catch (e) {
    if (e instanceof DeploymentError) return error(e.message, e.status);
    throw e;
  }
});
