import { getDb } from "@/lib/db";
import { getGithubAccount } from "@/lib/db/queries";
import { githubConfig } from "@/lib/server/config";
import { json } from "@/lib/server/http";
import { currentUser } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/auth/me → { configured, user, github }
export async function GET() {
  const cfg = githubConfig();
  if (!cfg.configured) return json({ configured: false, user: null, github: null });
  const user = await currentUser();
  const acct = user ? getGithubAccount(getDb(), user.id) : undefined;
  return json({
    configured: true,
    user,
    github: acct ? { scopes: acct.scopes.split(/[ ,]+/).filter(Boolean), connectedAt: acct.connected_at } : null,
  });
}
