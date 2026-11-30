import { getDb } from "@/lib/db";
import { connectedGithubIds } from "@/lib/db/queries";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { githubFor } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/github/repos → repositories the user can access on GitHub, flagged if already connected
export const GET = withAdmin(async (user) => {
  const gh = githubFor(user.id);
  if (!gh) return error("GitHub is not connected", 401);
  const [repos, connected] = [await gh.repos(), connectedGithubIds(getDb(), user.id)];
  return json({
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
