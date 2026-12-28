import { getDb } from "@/lib/db";
import { getRepository, hasRunningSync } from "@/lib/db/queries";
import { error, json, parseId, withUser } from "@/lib/server/http";
import { importRepository } from "@/lib/server/importer";
import { accessForRepo, installHint } from "@/lib/github/app";
import { publish } from "@/lib/live/bus";
import { audit } from "@/lib/governance/audit";
import { syncApprovals } from "@/lib/governance/store";
import { refreshPrCandidates } from "@/lib/live/sync";
import { clearSyncProblem } from "@/lib/live/syncHealth";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

// POST /api/repositories/:id/import  { pulls?: boolean, commits?: boolean, releases?: boolean }
export const POST = withUser(async (user, req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  const db = getDb();
  const repo = id && getRepository(db, user.id, id);
  if (!repo) return error("Repository not found", 404);
  if (hasRunningSync(db, repo.id)) return error("An import is already running for this repository", 409);

  const body = (await req.json().catch(() => ({}))) as Partial<Record<"pulls" | "commits" | "releases" | "manifests", boolean>>;
  const scope = { pulls: body.pulls !== false, commits: body.commits !== false, releases: body.releases !== false, manifests: body.manifests !== false };
  if (!scope.pulls && !scope.commits && !scope.releases) return error("Select at least one of pulls, commits, releases");

  let access: Awaited<ReturnType<typeof accessForRepo>>;
  try {
    access = await accessForRepo(db, { ...repo, user_id: user.id });
  } catch (e) {
    return error(`${e instanceof Error ? e.message : e}${installHint(repo.full_name)}`, 502);
  }
  if (!access) return error(`GitHub is not connected.${installHint(repo.full_name)}`, 401);
  const gh = access.client;

  const { cause: _cause, ...result } = await importRepository(db, gh, repo, scope);
  audit(db, { userId: user.id, actor: user.login, action: result.status === "succeeded" ? "sync.import" : "sync.failed", repositoryId: repo.id, subject: repo.full_name, summary: result.status === "succeeded" ? `Imported ${result.pulls} PRs, ${result.commits} commits, ${result.releases} releases (${result.assessments?.assessed ?? 0} assessed)` : `Import failed: ${result.error}` });
  if (result.status === "succeeded") {
    clearSyncProblem(db, repo.id);
    // Score open PRs straight away and tell open dashboards
    try {
      const live = await refreshPrCandidates(db, gh, { ...repo, user_id: user.id }, new Set());
      syncApprovals(db, user.id);
      publish({ userId: user.id, repositoryId: repo.id, repository: repo.full_name, type: "sync.completed", title: `${repo.full_name} imported`, detail: `${result.releases} releases, ${result.pulls} PRs, ${result.commits} commits · ${live.assessed} open PRs scored` });
    } catch {}
  }
  return json({ result, repository: getRepository(db, user.id, repo.id) }, result.status === "succeeded" ? 200 : 502);
});
