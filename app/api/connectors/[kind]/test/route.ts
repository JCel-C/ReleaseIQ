import { getDb } from "@/lib/db";
import { error, json, withAdmin } from "@/lib/server/http";
import { ConnectorError, testConnector } from "@/lib/workitems/connectors";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ kind: string }> };

// POST /api/connectors/:kind/test → check the URL and credentials with a read-only call (admins)
export const POST = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const kind = (await params).kind;
  if (kind !== "jira" && kind !== "azure") return error("Connector not found", 404);
  try {
    return json(await testConnector(getDb(), user.id, kind));
  } catch (e) {
    if (e instanceof ConnectorError) return error(e.message, e.status);
    throw e;
  }
});
