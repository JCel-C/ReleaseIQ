import { getDb } from "@/lib/db";
import { OrgError, platformUpdate } from "@/lib/org";
import { error, json } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/platform/orgs/:id { plan?, status?, extendTrialDays? } (platform admins only)
export const PATCH = withPlatformAdmin(async (user, req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!Number.isInteger(id) || !body) return error("Send JSON changes for an organisation");
  try {
    return json({ org: platformUpdate(getDb(), id, user.login, body) });
  } catch (e) {
    if (e instanceof OrgError) return error(e.message, e.status);
    throw e;
  }
});
