import { getDb } from "@/lib/db";
import { audit } from "@/lib/governance/audit";
import { publish } from "@/lib/live/bus";
import { accessForRepo } from "@/lib/github/app";
import { repositoriesOf } from "@/lib/live/views";
import { refreshPipelines } from "@/lib/pipelines/store";
import { json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/pipelines/refresh → fetch CI/CD runs for every connected repository now (admins)
export const POST = withAdmin(async (user) => {
  const db = getDb();
  let runs = 0;
  const errors: string[] = [];
  const repos = repositoriesOf(db, user.id);
  for (const [i, r] of repos.entries()) {
    const gh = (await accessForRepo(db, { full_name: r.full_name, user_id: user.id }).catch(() => null))?.client;
    const res = await refreshPipelines(db, user.id, { github: gh ? { client: gh, repoFullName: r.full_name } : undefined, force: i === 0 });
    runs += res.runs;
    errors.push(...res.errors);
  }
  if (!repos.length) {
    const res = await refreshPipelines(db, user.id, { force: true });
    runs += res.runs;
    errors.push(...res.errors);
  }
  audit(db, { userId: user.id, actor: user.login, action: "pipeline.refreshed", summary: `Refreshed pipeline runs: ${runs} matched${errors.length ? `, ${errors.length} error(s)` : ""}`, details: { repositories: repos.length, runs, errors } });
  publish({ userId: user.id, repositoryId: 0, repository: "", type: "governance.changed", title: `Pipeline runs refreshed (${runs})` });
  return json({ runs, errors });
});
