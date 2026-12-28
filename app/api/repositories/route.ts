import { assertCanAddRepositories, ensureOrg, OrgError } from "@/lib/org";
import { getDb } from "@/lib/db";
import { connectRepository, listRepositories } from "@/lib/db/queries";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { accessForRepo, installHint } from "@/lib/github/app";
import { GitHubError } from "@/lib/server/github";
import { ensureWebhook, saveWebhookStatus, type WebhookStatus } from "@/lib/live/webhooks";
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

  const db = getDb();
  const already = new Set((db.prepare(`SELECT lower(full_name) AS n FROM repositories WHERE user_id = ?`).all(user.id) as unknown as { n: string }[]).map((r) => r.n));
  try {
    assertCanAddRepositories(db, user.id, names.filter((n) => !already.has(n.toLowerCase())).length);
  } catch (e) {
    if (e instanceof OrgError) return error(e.message, e.status);
    throw e;
  }
  // Read each repository through the GitHub App installation on its owner, or the connecting person's token.
  const access = new Map<string, NonNullable<Awaited<ReturnType<typeof accessForRepo>>>>();
  const connected = [];
  for (const name of names) {
    let a: Awaited<ReturnType<typeof accessForRepo>>;
    try {
      a = await accessForRepo(db, { full_name: name, user_id: user.id });
      if (!a) return error(`GitHub is not connected.${installHint(name)}`, 401);
      connected.push(connectRepository(db, user.id, await a.client.repo(name))); // verifies access
    } catch (e) {
      if (e instanceof GitHubError && [401, 403, 404].includes(e.status)) return error(`Release Steward can't read ${name}.${installHint(name)}`, 403);
      throw e;
    }
    access.set(name.toLowerCase(), a);
  }
  ensureOrg(db, user.id);
  // Live updates: the GitHub App's webhooks, or a repository webhook (best effort; the background sync covers repos without one)
  const webhooks = [];
  for (const r of connected) {
    const a = access.get(r.full_name.toLowerCase())!;
    const s: WebhookStatus = a.via === "app" ? { status: "active", url: "GitHub App" } : await ensureWebhook(a.client, r.full_name);
    saveWebhookStatus(db, r.id, s);
    webhooks.push({ repository: r.full_name, ...s });
    audit(db, { userId: user.id, actor: user.login, action: "repository.connected", repositoryId: r.id, subject: r.full_name, summary: `Connected ${r.full_name} (webhook: ${s.status}${s.error ? `, ${s.error}` : ""})` });
  }
  return json({ connected, webhooks, repositories: listRepositories(db, user.id) }, 201);
});
