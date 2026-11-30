import { getDb } from "@/lib/db";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { addMember, APPROVAL_ROLES, listTeam, TeamError } from "@/lib/team";

export const runtime = "nodejs";

// GET /api/team → { members, roles, me }
export const GET = withUser(async (user) => json({ members: listTeam(getDb(), user.id), roles: APPROVAL_ROLES, me: { login: user.login, roles: user.roles, admin: user.admin, isOwner: user.isOwner } }));

// POST /api/team { login, roles: string[], admin?: boolean } → add someone by GitHub username (admins only)
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON: { login, roles }");
  try {
    return json({ member: addMember(getDb(), user.id, user.login, body) }, 201);
  } catch (e) {
    if (e instanceof TeamError) return error(e.message, e.status);
    throw e;
  }
});
