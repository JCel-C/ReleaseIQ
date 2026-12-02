import { getDb } from "@/lib/db";
import { REPO_SCOPE_COOKIE, resolveScope } from "@/lib/live/repoScope";
import { repositoriesOf } from "@/lib/live/views";
import { error, json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

const current = (req: Request) => req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${REPO_SCOPE_COOKIE}=`))?.slice(REPO_SCOPE_COOKIE.length + 1) ?? null;

// GET /api/repo-scope → the workspace's repositories and which ones the screens are narrowed to (null = all)
export const GET = withUser(async (user, req: Request) => {
  const db = getDb();
  return json({ repositories: repositoriesOf(db, user.id).map((r) => ({ id: r.id, fullName: r.full_name, name: r.name })), selected: resolveScope(db, user.id, current(req)) });
});

// POST /api/repo-scope { repositoryIds: number[] } → narrow every screen to these repositories; [] = all
export const POST = withUser(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as { repositoryIds?: unknown } | null;
  if (!body || !Array.isArray(body.repositoryIds)) return error("Send { repositoryIds: number[] }");
  const selected = resolveScope(getDb(), user.id, body.repositoryIds.join(","));
  const res = json({ selected });
  res.headers.append("Set-Cookie", `${REPO_SCOPE_COOKIE}=${selected ? selected.join(",") : ""}; Path=/; SameSite=Lax; HttpOnly; Max-Age=${selected ? 31536000 : 0}`);
  return res;
});
