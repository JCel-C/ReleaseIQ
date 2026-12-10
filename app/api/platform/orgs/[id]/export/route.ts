import { getDb } from "@/lib/db";
import { ownerOfOrg, privacyErrors, zipResponse } from "@/lib/privacy/http";
import { error } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// GET /api/platform/orgs/:id/export → the organisation's data export (platform admins; e.g. after a contract ends)
export const GET = withPlatformAdmin(async (user, _req: Request, { params }: Ctx) => {
  const owner = ownerOfOrg(getDb(), Number((await params).id));
  if (!owner) return error("Organisation not found", 404);
  return privacyErrors(() => zipResponse(getDb(), owner, `Release Steward (${user.login})`));
});
