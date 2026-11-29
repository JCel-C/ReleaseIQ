import { getDb } from "@/lib/db";
import { connectRepository, listRepositories } from "@/lib/db/queries";
import { error, json, withUser } from "@/lib/server/http";
import { githubFor } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/repositories → connected repositories with imported counts
export const GET = withUser(async (user) => json({ repositories: listRepositories(getDb(), user.id) }));

// POST /api/repositories  { fullNames: ["owner/repo", …] } → connect repositories
export const POST = withUser(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { fullNames?: unknown };
  const names = Array.isArray(body.fullNames) ? body.fullNames.filter((n): n is string => typeof n === "string" && /^[\w.-]+\/[\w.-]+$/.test(n)) : [];
  if (names.length === 0) return error("Provide fullNames: [\"owner/repo\"]");
  if (names.length > 50) return error("Connect at most 50 repositories at a time");

  const gh = githubFor(user.id);
  if (!gh) return error("GitHub is not connected", 401);

  const db = getDb();
  const connected = [];
  for (const name of names) connected.push(connectRepository(db, user.id, await gh.repo(name))); // verifies access
  return json({ connected, repositories: listRepositories(db, user.id) }, 201);
});
