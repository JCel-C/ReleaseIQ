import { getDb } from "@/lib/db";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { ConnectorError, listConnectors, saveConnector } from "@/lib/workitems/connectors";

export const runtime = "nodejs";

// GET /api/connectors → configured Jira / Azure DevOps connectors (tokens are never returned)
export const GET = withUser(async (user) => json({ connectors: listConnectors(getDb(), user.id) }));

// POST /api/connectors { kind: "jira"|"azure", baseUrl, username?, token?, projects?: string[] } (admins).
// Omitting token on an existing connector keeps the stored one.
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON connector settings");
  try {
    return json({ connector: saveConnector(getDb(), user.id, user.login, body) });
  } catch (e) {
    if (e instanceof ConnectorError) return error(e.message, e.status);
    throw e;
  }
});
