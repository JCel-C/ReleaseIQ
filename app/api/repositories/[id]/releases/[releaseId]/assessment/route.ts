import { getDb } from "@/lib/db";
import { getRepository } from "@/lib/db/queries";
import { getAssessment, getAssessmentMarkdown } from "@/lib/engine";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string; releaseId: string }> };

// GET /api/repositories/:id/releases/:releaseId/assessment
//   → full assessment, explanations per dimension and the Risk Explanation v2 narrative
//   ?format=markdown → the narrative as a Markdown document (evidence pack / change record)
export const GET = withUser(async (user, req: Request, { params }: Ctx) => {
  const p = await params;
  const id = parseId(p.id);
  const releaseId = parseId(p.releaseId);
  const db = getDb();
  const repo = id && getRepository(db, user.id, id);
  if (!repo || !releaseId) return error("Repository not found", 404);
  if (new URL(req.url).searchParams.get("format") === "markdown") {
    const md = getAssessmentMarkdown(db, repo.id, releaseId);
    if (!md) return error("No assessment for this release yet. POST /api/repositories/:id/assessments to run the engine.", 404);
    return new Response(md, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `inline; filename="releasesteward-assessment-${releaseId}.md"`, "Cache-Control": "no-store" } });
  }
  const assessment = getAssessment(db, repo.id, releaseId);
  if (!assessment) return error("No assessment for this release yet. POST /api/repositories/:id/assessments to run the engine.", 404);
  return json({ assessment });
});
