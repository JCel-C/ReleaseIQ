import { getDb } from "@/lib/db";
import { cancelDeletion, pendingDeletion, purgeOrganisation, requestDeletion } from "@/lib/privacy";
import { ownerOfOrg, privacyErrors } from "@/lib/privacy/http";
import { error, json } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

const owner = async (params: Ctx["params"]) => ownerOfOrg(getDb(), Number((await params).id));

// POST /api/platform/orgs/:id/deletion { confirmName, graceDays?, now? } → schedule; with now: true, delete straight away
export const POST = withPlatformAdmin(async (user, req: Request, { params }: Ctx) => {
  const ownerId = await owner(params);
  if (!ownerId) return error("Organisation not found", 404);
  const body = (await req.json().catch(() => ({}))) as { confirmName?: unknown; graceDays?: unknown; now?: unknown };
  return privacyErrors(async () => {
    const db = getDb();
    const d = pendingDeletion(db, ownerId) ?? (await requestDeletion(db, ownerId, user.login, { confirmName: body.confirmName, graceDays: body.now === true ? 0 : Number(body.graceDays ?? 14), byPlatform: true }));
    if (body.now !== true) return json({ deletion: d }, 201);
    return json({ deleted: await purgeOrganisation(db, d.id, `Release Steward (${user.login})`) });
  });
});

// DELETE /api/platform/orgs/:id/deletion → cancel a scheduled deletion
export const DELETE = withPlatformAdmin(async (user, _req: Request, { params }: Ctx) => {
  const ownerId = await owner(params);
  if (!ownerId) return error("Organisation not found", 404);
  return privacyErrors(async () => json(await cancelDeletion(getDb(), ownerId, user.login, { byPlatform: true })));
});
