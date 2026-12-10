import { getDb } from "@/lib/db";
import { error, json, parseId, withAdmin } from "@/lib/server/http";
import { setRepositoryMethodology, SettingsError } from "@/lib/workspace";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// PUT /api/repositories/:id/methodology { methodology: "scrum" | … | null } (admins; null = use .releasesteward.yml or the default)
export const PUT = withAdmin(async (user, req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id) return error("Repository not found", 404);
  const body = (await req.json().catch(() => null)) as { methodology?: unknown } | null;
  if (!body || !("methodology" in body)) return error('Send JSON: { "methodology": "scrum" }');
  try {
    return json({ methodology: setRepositoryMethodology(getDb(), user.id, user.login, id, body.methodology) });
  } catch (e) {
    if (e instanceof SettingsError) return error(e.message, e.status);
    throw e;
  }
});
