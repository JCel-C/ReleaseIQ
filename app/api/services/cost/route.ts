import { getDb } from "@/lib/db";
import { error, json, withAdmin } from "@/lib/server/http";
import { setServiceCost, SettingsError } from "@/lib/workspace";

export const runtime = "nodejs";

// PUT /api/services/cost { service: "payments-api", costPerHour: 25000 | null } (admins; null = use the default by criticality)
export const PUT = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as { service?: unknown; costPerHour?: unknown } | null;
  if (!body || !("costPerHour" in body)) return error('Send JSON: { "service": "…", "costPerHour": 25000 }');
  try {
    return json({ costs: setServiceCost(getDb(), user.id, user.login, body.service, body.costPerHour) });
  } catch (e) {
    if (e instanceof SettingsError) return error(e.message, e.status);
    throw e;
  }
});
