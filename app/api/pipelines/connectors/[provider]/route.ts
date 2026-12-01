import { getDb } from "@/lib/db";
import { CONNECTOR_PROVIDERS, PipelineConnectorError, removePipelineConnector, type ConnectorProvider } from "@/lib/pipelines/store";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ provider: string }> };

// DELETE /api/pipelines/connectors/:provider → disconnect a CI/CD tool and drop its cached runs (admins)
export const DELETE = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const provider = (await params).provider as ConnectorProvider;
  if (!CONNECTOR_PROVIDERS.includes(provider)) return error("Connector not found", 404);
  try {
    removePipelineConnector(getDb(), user.id, user.login, provider);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof PipelineConnectorError) return error(e.message, e.status);
    throw e;
  }
});
