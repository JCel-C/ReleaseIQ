import { getDb } from "@/lib/db";
import { CONNECTOR_PROVIDERS, PipelineConnectorError, testPipelineConnector, type ConnectorProvider } from "@/lib/pipelines/store";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ provider: string }> };

// POST /api/pipelines/connectors/:provider/test → check the credentials with read-only calls (admins)
export const POST = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const provider = (await params).provider as ConnectorProvider;
  if (!CONNECTOR_PROVIDERS.includes(provider)) return error("Connector not found", 404);
  try {
    return json(await testPipelineConnector(getDb(), user.id, provider));
  } catch (e) {
    if (e instanceof PipelineConnectorError) return error(e.message, e.status);
    throw e;
  }
});
