import { getDb } from "@/lib/db";
import { DemoRequestError, setDemoRequestStatus, type DemoStatus } from "@/lib/demoRequests";
import { error, json } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/platform/demo-requests/:id { status: "new" | "contacted" | "closed" } (platform admins only)
export const PATCH = withPlatformAdmin(async (user, req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => null)) as { status?: DemoStatus } | null;
  if (!Number.isInteger(id) || !body?.status) return error("Send the new status");
  try {
    return json({ request: setDemoRequestStatus(getDb(), id, body.status, user.login) });
  } catch (e) {
    if (e instanceof DemoRequestError) return error(e.message, e.status);
    throw e;
  }
});
