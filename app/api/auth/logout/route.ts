import { json } from "@/lib/server/http";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/governance/audit";
import { currentUser, endSession } from "@/lib/server/session";

export const runtime = "nodejs";

// POST /api/auth/logout
export async function POST() {
  const user = await currentUser().catch(() => null);
  if (user) audit(getDb(), { userId: user.id, actor: user.login, action: "auth.signout", summary: `${user.login} signed out` });
  await endSession();
  return json({ ok: true });
}
