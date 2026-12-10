import { getDb } from "@/lib/db";
import { resetMfa } from "@/lib/auth/sessions";
import { error, json } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/platform/orgs/:id/reset-mfa → reset the organisation owner's multi-factor authentication (platform admins),
// for an owner who lost their phone and recovery codes. Recorded in that organisation's audit log.
export const POST = withPlatformAdmin(async (user, _req: Request, { params }: Ctx) => {
  const db = getDb();
  const o = db.prepare(`SELECT owner_user_id FROM organizations WHERE id = ?`).get(Number((await params).id)) as unknown as { owner_user_id: number } | undefined;
  if (!o) return error("Organisation not found", 404);
  resetMfa(db, o.owner_user_id, `Release Steward (${user.login})`, o.owner_user_id);
  return json({ ok: true });
});
