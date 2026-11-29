import { getDb } from "@/lib/db";
import { getRepository } from "@/lib/db/queries";
import { parseId } from "@/lib/server/http";

export type ReleaseCtx = { params: Promise<{ id: string; releaseId: string }> };

/** Resolve :id/:releaseId to a release owned by the user, or null. */
export async function ownedRelease(userId: number, params: ReleaseCtx["params"]) {
  const p = await params;
  const id = parseId(p.id);
  const releaseId = parseId(p.releaseId);
  const db = getDb();
  if (!id || !releaseId || !getRepository(db, userId, id)) return null;
  const ok = db.prepare(`SELECT 1 FROM releases WHERE id = ? AND repository_id = ?`).get(releaseId, id);
  return ok ? { db, repositoryId: id, releaseId } : null;
}
