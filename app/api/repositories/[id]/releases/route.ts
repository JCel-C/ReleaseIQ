import { getDb } from "@/lib/db";
import { getRepository, listReleases } from "@/lib/db/queries";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// GET /api/repositories/:id/releases?limit=50&offset=0 → imported releases from the local database
export const GET = withUser(async (user, req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  const db = getDb();
  const repo = id && getRepository(db, user.id, id);
  if (!repo) return error("Repository not found", 404);
  const url = new URL(req.url);
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  return json({ items: listReleases(db, repo.id, limit, offset), limit, offset });
});
