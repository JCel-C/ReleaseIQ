import { assertCanAddRepositories, ensureOrg, OrgError } from "@/lib/org";
import { getDb } from "@/lib/db";
import { connectRepository, listRepositories } from "@/lib/db/queries";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { githubFor } from "@/lib/server/session";
import { ensureWebhook, saveWebhookStatus } from "@/lib/live/webhooks";
import { audit } from "@/lib/governance/audit";

export const runtime = "nodejs";

// GET /api/repositories → connected repositories with imported counts
export const GET = withUser(async (user) => json({ repositories: listRepositories(getDb(), user.id) }));

// POST /api/repositories  { fullNames: ["owner/repo", …] } → connect repositories
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { fullNames?: unknown };
  const names = Array.isArray(body.fullNames) ? body.fullNames.filter((n): n is string => typeof n === "string" && /^[\w.-]+\/[\w.-]+$/.test(n)) : [];
  if (names.length === 0) return error("Provide fullNames: [\"owner/repo\"]");
  if (names.length > 50) return error("Connect at most 50 repositories at a time");

  const gh = githubFor(user.id);
  if (!gh) return error("GitHub is not connected", 401);

  const db = getDb();
  const already = new Set((db.prepare(`SELECT lower(full_name) AS n FROM repositories WHERE user_id = ?`).all(user.id) as unknown as { n: string }[]).map((r) => r.n));
  try {
    assertCanAddRepositories(db, user.id, names.filter((n) => !already.has(n.toLowerCase())).length);
  } catch (e) {
    if (e instanceof OrgError) return error(e.message, e.status);
    throw e;
  }
  const connected = [];
  for (const name of names) connected.push(connectRepository(db, user.id, await gh.repo(name))); // verifies access
  ensureOrg(db, user.id);
  // Live updates: point a webhook at this server (best effort; the background sync covers repos without one)
  const webhooks = [];
  for (const r of connected) {
    const s = await ensureWebhook(gh, r.full_name);
    saveWebhookStatus(db, r.id, s);
    webhooks.push({ repository: r.full_name, ...s });
    audit(db, { userId: user.id, actor: user.login, action: "repository.connected", repositoryId: r.id, subject: r.full_name, summary: `Connected ${r.full_name} (webhook: ${s.status}${s.error ? `, ${s.error}` : ""})` });
  }
  return json({ connected, webhooks, repositories: listRepositories(db, user.id) }, 201);
});
