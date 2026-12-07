import { getDb } from "@/lib/db";
import { acceptLegal, LEGAL_VERSION } from "@/lib/legal";
import { error, json, withUser } from "@/lib/server/http";
import { clientIp } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

// POST /api/legal/accept → the organisation's owner accepts the current Terms / DPA (works while read-only)
export const POST = withUser(async (user, req: Request) => {
  if (!user.isOwner) return error("Only the organisation's owner can accept the terms for it.", 403);
  acceptLegal(getDb(), user.id, user.login, { ip: clientIp(req) });
  return json({ ok: true, version: LEGAL_VERSION });
});
