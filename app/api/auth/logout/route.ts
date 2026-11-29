import { json } from "@/lib/server/http";
import { endSession } from "@/lib/server/session";

export const runtime = "nodejs";

// POST /api/auth/logout
export async function POST() {
  await endSession();
  return json({ ok: true });
}
