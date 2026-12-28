import { getDb } from "@/lib/db";
import { connectedGithubIds } from "@/lib/db/queries";
import { appConfig, installationRepositories, listInstallations } from "@/lib/github/app";
import type { GhRepo } from "@/lib/server/github";
import { error, json, withAdmin } from "@/lib/server/http";
import { githubFor } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/github/repos → repositories Release Steward can read, flagged if already connected.
// With the GitHub App: the repositories of the workspace's installations. Without it: the person's own.
export const GET = withAdmin(async (user) => {
  const db = getDb();
  const connected = connectedGithubIds(db, user.id);
  let repos: GhRepo[] = [];
  const errors: string[] = [];
  const app = appConfig().configured;
  if (app) {
    const seen = new Set<number>();
    for (const i of listInstallations(db, user.id).filter((i) => !i.suspended_at)) {
      try {
        for (const r of await installationRepositories(i.installation_id)) if (!seen.has(r.id)) (seen.add(r.id), repos.push(r));
      } catch (e) {
        errors.push(`${i.account_login}: ${e instanceof Error ? e.message : e}`);
      }
    }
    repos.sort((a, b) => (b.pushed_at ?? "").localeCompare(a.pushed_at ?? ""));
  } else {
    const gh = await githubFor(user.id);
    if (!gh) return error("GitHub is not connected", 401);
    repos = await gh.repos();
  }
  return json({
    source: app ? "app" : "oauth",
    errors,
    repositories: repos.map((r) => ({
      githubId: r.id,
      fullName: r.full_name,
      owner: r.owner.login,
      name: r.name,
      description: r.description,
      private: r.private,
      archived: r.archived,
      language: r.language,
      defaultBranch: r.default_branch,
      stars: r.stargazers_count,
      pushedAt: r.pushed_at,
      htmlUrl: r.html_url,
      connectedId: connected.get(r.id) ?? null,
    })),
  });
});
