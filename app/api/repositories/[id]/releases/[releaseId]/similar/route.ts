import { similarForRelease } from "@/lib/memory/store";
import { error, json, withUser } from "@/lib/server/http";
import { ownedRelease, type ReleaseCtx } from "../_shared";

export const runtime = "nodejs";

// GET …/releases/:releaseId/similar?limit=5 → similar past releases, their outcomes and the historical insight
export const GET = withUser(async (user, req: Request, { params }: ReleaseCtx) => {
  const r = await ownedRelease(user.id, params);
  if (!r) return error("Release not found", 404);
  const limit = Math.min(20, Math.max(1, Number(new URL(req.url).searchParams.get("limit")) || 5));
  const result = similarForRelease(r.db, user.id, r.releaseId, limit);
  if (!result) return error("No memory for this release yet. It is captured when the release is assessed.", 404);
  return json(result);
});
