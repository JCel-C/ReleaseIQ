import { getDb } from "@/lib/db";
import { EntraError } from "@/lib/entra/graph";
import { verifyMember } from "@/lib/entra/store";
import { error, json, withAdmin } from "@/lib/server/http";
import { TeamError } from "@/lib/team";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/team/:id/verify → look the member up in Microsoft Entra again (name, job title, enabled) (admins)
export const POST = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return error("Team member not found", 404);
  try {
    return json(await verifyMember(getDb(), user.id, user.login, id));
  } catch (e) {
    if (e instanceof TeamError || e instanceof EntraError) return error(e.message, e.status);
    throw e;
  }
});
