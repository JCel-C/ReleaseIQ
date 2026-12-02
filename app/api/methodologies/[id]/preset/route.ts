import { getDb } from "@/lib/db";
import { error, json, withAdmin } from "@/lib/server/http";
import { applyPreset, SettingsError } from "@/lib/workspace";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/methodologies/:id/preset → apply that methodology's policy preset to the workspace (admins)
export const POST = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  try {
    return json(applyPreset(getDb(), user.id, user.login, (await params).id));
  } catch (e) {
    if (e instanceof SettingsError) return error(e.message, e.status);
    throw e;
  }
});
