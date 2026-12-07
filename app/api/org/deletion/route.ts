import { getDb } from "@/lib/db";
import { cancelDeletion, pendingDeletion, requestDeletion } from "@/lib/privacy";
import { privacyErrors } from "@/lib/privacy/http";
import { error, json, withAdmin, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/org/deletion → the pending deletion, if any
export const GET = withUser(async (user) => json({ deletion: pendingDeletion(getDb(), user.id) }));

// POST /api/org/deletion { confirmName } → schedule the organisation's deletion (the owner only)
export const POST = withUser(async (user, req: Request) => {
  if (!user.isOwner) return error("Only the organisation's owner can delete it", 403);
  const body = (await req.json().catch(() => ({}))) as { confirmName?: unknown };
  return privacyErrors(async () => json({ deletion: await requestDeletion(getDb(), user.id, user.login, { confirmName: body.confirmName }) }, 201));
});

// DELETE /api/org/deletion → cancel it (admins)
export const DELETE = withAdmin(async (user) => privacyErrors(async () => json(await cancelDeletion(getDb(), user.id, user.login))));
