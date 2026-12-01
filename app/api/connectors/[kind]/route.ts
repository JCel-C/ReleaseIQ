import { getDb } from "@/lib/db";
import { error, json, withAdmin } from "@/lib/server/http";
import { ConnectorError, removeConnector } from "@/lib/workitems/connectors";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ kind: string }> };

// DELETE /api/connectors/:kind → disconnect Jira or Azure DevOps and drop its cached work items (admins)
export const DELETE = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const kind = (await params).kind;
  if (kind !== "jira" && kind !== "azure") return error("Connector not found", 404);
  try {
    removeConnector(getDb(), user.id, user.login, kind);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof ConnectorError) return error(e.message, e.status);
    throw e;
  }
});
