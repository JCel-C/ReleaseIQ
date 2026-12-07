import { getDb } from "@/lib/db";
import { createOrg, OrgError, orgState, PLANS, renameOrg } from "@/lib/org";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { rateLimited } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

// GET /api/org → the viewer's organisation, its plan state (usage, limits, trial) and the plans
export const GET = withUser(async (user) => json({ ...(orgState(getDb(), user.id) ?? { org: null, state: null }), plans: PLANS }));

// POST /api/org { name } → sign up: create your organisation with a free trial
export const POST = withUser(async (user, req: Request) => {
  if (!user.isOwner) return error("You're already a member of an organisation", 409);
  const limited = rateLimited(req, "signup");
  if (limited) return limited;
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  try {
    return json({ org: createOrg(getDb(), user.id, user.login, body) }, 201);
  } catch (e) {
    if (e instanceof OrgError) return error(e.message, e.status);
    throw e;
  }
});

// PATCH /api/org { name } → rename (admins)
export const PATCH = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  try {
    return json({ org: renameOrg(getDb(), user.id, user.login, body.name) });
  } catch (e) {
    if (e instanceof OrgError) return error(e.message, e.status);
    throw e;
  }
});
