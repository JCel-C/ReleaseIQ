import { getDb } from "@/lib/db";
import { deleteRepository, getRepository, listSyncRuns } from "@/lib/db/queries";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// GET /api/repositories/:id → repository summary + recent sync runs
export const GET = withUser(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  const repo = id && getRepository(getDb(), user.id, id);
  if (!repo) return error("Repository not found", 404);
  return json({ repository: repo, syncRuns: listSyncRuns(getDb(), repo.id) });
});

// DELETE /api/repositories/:id → disconnect and delete its imported data
export const DELETE = withUser(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id || !deleteRepository(getDb(), user.id, id)) return error("Repository not found", 404);
  return json({ ok: true });
});
