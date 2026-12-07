import { getDb } from "@/lib/db";
import { appConfig, installationFor, listInstallations, manageUrl } from "@/lib/github/app";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/github/installations → the GitHub App's state for this workspace: installations, and connected
// repositories that no installation covers yet (still read with a person's token).
export const GET = withUser(async (user) => {
  const db = getDb();
  const cfg = appConfig();
  const repos = db.prepare(`SELECT full_name FROM repositories WHERE user_id = ? ORDER BY lower(full_name)`).all(user.id) as unknown as { full_name: string }[];
  return json({
    app: { configured: cfg.configured, slug: cfg.configured ? cfg.slug : null, installPath: "/api/github/app/install", publicPage: cfg.configured ? `https://github.com/apps/${cfg.slug}` : null },
    installations: listInstallations(db, user.id).map((i) => ({
      id: i.installation_id,
      account: i.account_login,
      type: i.account_type,
      selection: i.repository_selection,
      suspended: Boolean(i.suspended_at),
      addedBy: i.added_by,
      addedAt: i.created_at,
      manageUrl: manageUrl(i),
    })),
    needsApp: cfg.configured ? repos.filter((r) => !installationFor(db, user.id, r.full_name)).map((r) => r.full_name) : [],
  });
});
