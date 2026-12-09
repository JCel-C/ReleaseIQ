import { getDb } from "@/lib/db";
import { aiState, assistantFor, subjectContext } from "@/lib/assistant";
import { error, json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

// GET /api/assistant/:slug → { state, brief, answers } for a release (live-<id>) or open PR (pr-<repo>-<n>). No call to Claude.
export const GET = withUser(async (user, _req: Request, { params }: Ctx) => {
  const slug = (await params).slug;
  const db = getDb();
  const s = subjectContext(db, user.id, slug);
  if (!s) return error("Not found", 404);
  return json({ state: aiState(db, user.id), ...assistantFor(db, user.id, slug, s.inputHash), evidence: s.ctx.evidence });
});
