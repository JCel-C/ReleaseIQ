import { getDb } from "@/lib/db";
import { resetMfa } from "@/lib/auth/sessions";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/team/:id/reset-mfa → remove a member's authenticator app and recovery codes and log them out (admins).
// They set up a new authenticator app at their next login.
export const POST = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  const db = getDb();
  const m = db.prepare(`SELECT user_id, login FROM team_members WHERE id = ? AND owner_user_id = ?`).get(id, user.id) as unknown as { user_id: number | null; login: string } | undefined;
  if (!m) return error("Team member not found", 404);
  if (!m.user_id) return error(`${m.login} hasn't logged in yet, so there's nothing to reset`, 409);
  if (m.user_id === user.personId) return error("You can't reset your own multi-factor authentication. Ask another admin, or Release Steward for the workspace owner.", 403);
  resetMfa(db, m.user_id, user.login, user.id);
  return json({ ok: true });
});
