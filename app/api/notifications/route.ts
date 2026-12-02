import { getDb } from "@/lib/db";
import { hasLiveData } from "@/lib/live/views";
import { demoNotifications, markAllRead, notificationsFor } from "@/lib/notifications";
import { error, json } from "@/lib/server/http";
import { currentViewer } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/notifications → the bell's feed: the signed-in user's own, or the demo feed
export async function GET() {
  try {
    const user = await currentViewer({ touch: false });
    const db = getDb();
    if (user && hasLiveData(db, user.id)) return json(notificationsFor(db, user.id, new Date(), { readerId: user.personId, roles: user.roles }));
    return json(demoNotifications());
  } catch (e) {
    console.error("[releaseiq] notifications failed", e);
    return error("Couldn't load notifications", 500);
  }
}

// POST /api/notifications/read is folded in here: { "read": "all" } marks everything read
export async function POST(req: Request) {
  const user = await currentViewer();
  if (!user) return error("Not signed in", 401);
  const body = (await req.json().catch(() => null)) as { read?: string } | null;
  if (body?.read !== "all") return error('Send { "read": "all" }', 400);
  return json({ lastReadAt: markAllRead(getDb(), user.personId) });
}
