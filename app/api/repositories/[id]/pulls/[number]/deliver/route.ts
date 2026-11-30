import { getDb } from "@/lib/db";
import { getRepository } from "@/lib/db/queries";
import type { Assessment } from "@/lib/engine/types";
import { githubConfig } from "@/lib/server/config";
import { deliveryResponse } from "@/lib/server/deliver";
import { deliveryGovernance } from "@/lib/governance/store";
import { error, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string; number: string }> };

// GET /api/repositories/:id/pulls/:number/deliver?format=…  → delivery documents for an open-PR assessment
export const GET = withUser(async (user, req: Request, { params }: Ctx) => {
  const p = await params;
  const id = parseId(p.id);
  const number = parseId(p.number);
  const db = getDb();
  const repo = id && getRepository(db, user.id, id);
  if (!repo || !number) return error("Pull request not found", 404);
  const row = db.prepare(`SELECT content, html_url, assessed_at, author_login FROM pr_assessments WHERE repository_id = ? AND number = ?`).get(repo.id, number) as unknown as { content: string; html_url: string; assessed_at: string; author_login: string | null } | undefined;
  if (!row) return error("This pull request has not been assessed yet", 404);
  const assessment = JSON.parse(row.content) as Assessment;
  const governance = deliveryGovernance(db, user.id, { type: "pr", repositoryId: repo.id, ref: number, author: row.author_login, assessment });
  return deliveryResponse(
    req,
    { assessment, repository: repo.full_name, generatedAt: row.assessed_at, links: { pr: row.html_url, app: `${githubConfig().appUrl}/releases/pr-${repo.id}-${number}` }, governance },
    { base: `/api/repositories/${repo.id}/pulls/${number}/deliver`, assessedAt: row.assessed_at, audit: { db, userId: user.id, actor: user.login, repositoryId: repo.id, subject: `${repo.full_name} PR #${number}` } },
  );
});
