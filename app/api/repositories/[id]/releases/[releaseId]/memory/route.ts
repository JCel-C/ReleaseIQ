import { getMemory } from "@/lib/memory/store";
import { error, json, withUser } from "@/lib/server/http";
import { ownedRelease, type ReleaseCtx } from "../_shared";

export const runtime = "nodejs";

// GET …/releases/:releaseId/memory → decision-time snapshot, fingerprint, outcome and linked incidents
export const GET = withUser(async (user, _req: Request, { params }: ReleaseCtx) => {
  const r = await ownedRelease(user.id, params);
  if (!r) return error("Release not found", 404);
  const memory = getMemory(r.db, user.id, r.releaseId);
  if (!memory) return error("No memory for this release yet. It is captured when the release is assessed.", 404);
  return json({ memory });
});
