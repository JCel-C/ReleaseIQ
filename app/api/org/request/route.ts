import { getDb } from "@/lib/db";
import { OrgError, requestPlan } from "@/lib/org";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/org/request { plan: "team"|"business"|"enterprise" } → ask Release Steward for a plan (admins). Works while read-only.
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { plan?: unknown };
  try {
    return json({ org: requestPlan(getDb(), user.id, user.login, body.plan) });
  } catch (e) {
    if (e instanceof OrgError) return error(e.message, e.status);
    throw e;
  }
});
