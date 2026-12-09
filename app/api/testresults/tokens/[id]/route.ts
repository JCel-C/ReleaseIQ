import { getDb } from "@/lib/db";
import { error, json, parseId, withAdmin } from "@/lib/server/http";
import { revokeUploadToken } from "@/lib/testresults/store";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// DELETE /api/testresults/tokens/:id → revoke an upload token (admins). Uploads with it stop working at once.
export const DELETE = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id || !revokeUploadToken(getDb(), user.id, user.login, id)) return error("Token not found", 404);
  return json({ ok: true });
});
