import { getDb } from "@/lib/db";
import { error, json, withAdmin } from "@/lib/server/http";
import { removeMember, TeamError, updateMember } from "@/lib/team";
import { seatsChanged } from "@/lib/billing/seats";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

const idOf = async (params: Ctx["params"]) => {
  const n = Number((await params).id);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

// PATCH /api/team/:id { roles?, admin? } → change someone's roles (id 0 = the owner, before they have a row)
export const PATCH = withAdmin(async (user, req: Request, { params }: Ctx) => {
  const id = await idOf(params);
  if (id === null) return error("Team member not found", 404);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON: { roles, admin }");
  try {
    return json({ member: updateMember(getDb(), user.id, user.login, id, body) });
  } catch (e) {
    if (e instanceof TeamError) return error(e.message, e.status);
    throw e;
  }
});

// DELETE /api/team/:id → remove someone; their access ends on their next request
export const DELETE = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = await idOf(params);
  if (!id) return error("Team member not found", 404);
  try {
    removeMember(getDb(), user.id, user.login, id);
    seatsChanged(user.id, user.login);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof TeamError) return error(e.message, e.status);
    throw e;
  }
});
