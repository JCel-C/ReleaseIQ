import { getDb } from "@/lib/db";
import { getRepository } from "@/lib/db/queries";
import { assessRepository, listAssessments } from "@/lib/engine";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// GET /api/repositories/:id/assessments → one row per release (scores, levels, recommendation)
export const GET = withUser(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  const db = getDb();
  const repo = id && getRepository(db, user.id, id);
  if (!repo) return error("Repository not found", 404);
  return json({ assessments: listAssessments(db, repo.id) });
});

// POST /api/repositories/:id/assessments  { force?: boolean } → (re)assess every release
export const POST = withUser(async (user, req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  const db = getDb();
  const repo = id && getRepository(db, user.id, id);
  if (!repo) return error("Repository not found", 404);
  const body = (await req.json().catch(() => ({}))) as { force?: boolean };
  const result = assessRepository(db, repo.id, { force: body.force === true });
  return json({ result, assessments: listAssessments(db, repo.id) });
});
