import { getDb } from "@/lib/db";
import { getGithubAccount } from "@/lib/db/queries";
import { githubConfig } from "@/lib/server/config";
import { json } from "@/lib/server/http";
import { currentViewer } from "@/lib/server/session";
import { isPlatformAdmin } from "@/lib/org";

export const runtime = "nodejs";

// GET /api/auth/me → { configured, user, github, team }
// `user` is the signed-in person; `team` says which workspace they work in and their roles.
export async function GET() {
  const cfg = githubConfig();
  if (!cfg.configured) return json({ configured: false, user: null, github: null });
  const v = await currentViewer();
  const acct = v ? getGithubAccount(getDb(), v.personId) : undefined;
  return json({
    configured: true,
    user: v ? { id: v.personId, github_id: v.github_id, login: v.login, name: v.name, email: v.email, avatar_url: v.avatar_url } : null,
    github: acct ? { scopes: acct.scopes.split(/[ ,]+/).filter(Boolean), connectedAt: acct.connected_at } : null,
    team: v ? { roles: v.roles, admin: v.admin, isOwner: v.isOwner, workspace: v.workspace } : null,
    platformAdmin: v ? isPlatformAdmin(v.login) : false,
  });
}
