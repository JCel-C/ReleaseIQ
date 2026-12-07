import { getDb } from "@/lib/db";
import { forgetInstallation } from "@/lib/github/install";
import { error, json, parseId, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// DELETE /api/github/installations/:id → stop using an installation in this workspace (admins).
// The app stays installed on GitHub until someone removes it there.
export const DELETE = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id || !forgetInstallation(getDb(), user, id)) return error("Installation not found", 404);
  return json({ ok: true });
});
