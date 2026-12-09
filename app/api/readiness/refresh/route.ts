import { getDb } from "@/lib/db";
import { discoverPlans, parsePlanId, refreshPlan } from "@/lib/readiness";
import { json, withUser } from "@/lib/server/http";
import { ConnectorError } from "@/lib/workitems/connectors";

export const runtime = "nodejs";

// POST /api/readiness/refresh { plan? } → look for sprints, fix versions and iterations in the connected
// trackers, and (with a plan) list every item in it. Read-only towards Jira / Azure DevOps.
export const POST = withUser(async (user, req: Request) => {
  const db = getDb();
  const body = (await req.json().catch(() => ({}))) as { plan?: unknown };
  if (body.plan !== undefined && !parsePlanId(body.plan)) return json({ error: "Unknown sprint or version" }, 400);
  const found = await discoverPlans(db, user.id);
  let items: number | null = null;
  if (typeof body.plan === "string") {
    try {
      items = (await refreshPlan(db, user.id, body.plan)).items;
    } catch (e) {
      if (e instanceof ConnectorError) return json({ error: e.message, ...found }, e.status === 502 ? 502 : e.status);
      throw e;
    }
  }
  return json({ plans: found.plans, errors: found.errors, items });
});
