import { getDb } from "@/lib/db";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { addEntraMember } from "@/lib/entra/store";
import { EntraError } from "@/lib/entra/graph";
import { githubConfig } from "@/lib/server/config";
import { addMember, APPROVAL_ROLES, listTeam, TeamError } from "@/lib/team";

export const runtime = "nodejs";

// GET /api/team → { members, roles, me }
export const GET = withUser(async (user) => json({ members: listTeam(getDb(), user.id), roles: APPROVAL_ROLES, me: { login: user.login, roles: user.roles, admin: user.admin, isOwner: user.isOwner } }));

// POST /api/team (admins only)
//   { email, roles, admin? }  add someone by work email: checked in Microsoft Entra, then emailed a welcome
//   { login, roles, admin? }  add someone by GitHub username
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON: { login, roles }");
  try {
    if (typeof body.email === "string") return json(await addEntraMember(getDb(), user.id, user.login, body, githubConfig().appUrl), 201);
    return json({ member: addMember(getDb(), user.id, user.login, body) }, 201);
  } catch (e) {
    if (e instanceof TeamError || e instanceof EntraError) return error(e.message, e.status);
    throw e;
  }
});
