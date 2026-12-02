import { getDb } from "@/lib/db";
import { EntraError } from "@/lib/entra/graph";
import { resendWelcome } from "@/lib/entra/store";
import { githubConfig } from "@/lib/server/config";
import { error, json, withAdmin } from "@/lib/server/http";
import { TeamError } from "@/lib/team";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/team/:id/welcome → send the welcome email again (admins)
export const POST = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return error("Team member not found", 404);
  try {
    return json(await resendWelcome(getDb(), user.id, user.login, id, githubConfig().appUrl));
  } catch (e) {
    if (e instanceof TeamError || e instanceof EntraError) return error(e.message, e.status);
    throw e;
  }
});
