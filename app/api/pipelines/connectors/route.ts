import { getDb } from "@/lib/db";
import { AWS_READ_POLICY } from "@/lib/pipelines/providers";
import { listPipelineConnectors, PipelineConnectorError, savePipelineConnector } from "@/lib/pipelines/store";
import { error, json, withAdmin, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/pipelines/connectors → configured CI/CD connectors (secrets are never returned) and the AWS read-only policy
export const GET = withUser(async (user) => json({ connectors: listPipelineConnectors(getDb(), user.id), awsPolicy: AWS_READ_POLICY }));

// POST /api/pipelines/connectors { provider: "aws"|"azure"|"jenkins"|"gitlab", baseUrl?, username?, secret?, region?, projects?: string[] } (admins).
// Omitting secret on an existing connector keeps the stored one.
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON connector settings");
  try {
    return json({ connector: savePipelineConnector(getDb(), user.id, user.login, body) });
  } catch (e) {
    if (e instanceof PipelineConnectorError) return error(e.message, e.status);
    throw e;
  }
});
