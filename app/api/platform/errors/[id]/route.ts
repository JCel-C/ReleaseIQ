import { getDb } from "@/lib/db";
import { audit } from "@/lib/governance/audit";
import { resolveErrorGroup } from "@/lib/monitoring/errors";
import { error, json, parseId } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/platform/errors/:id { resolved: true } → mark fixed; it reopens (and alerts) if it happens again
export const PATCH = withPlatformAdmin(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id) return error("Unknown error", 404);
  const db = getDb();
  const g = resolveErrorGroup(db, id, user.login);
  if (!g) return error("Unknown error", 404);
  audit(db, { userId: user.id, actor: user.login, action: "platform.error_resolved", subject: g.fingerprint, summary: `${user.login} marked an error as resolved: ${g.message.slice(0, 120)}` });
  return json({ error: g });
});
