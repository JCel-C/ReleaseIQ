import { getDb } from "@/lib/db";
import { syncApprovals } from "@/lib/governance/store";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/governance/approvals?status=pending|approved|rejected|superseded|all
export const GET = withUser(async (user, req: Request) => {
  const db = getDb();
  syncApprovals(db, user.id);
  const status = new URL(req.url).searchParams.get("status") ?? "pending";
  const rows = db
    .prepare(`SELECT a.*, r.full_name AS repository FROM approvals a JOIN repositories r ON r.id = a.repository_id WHERE a.user_id = ? ${status === "all" ? "" : "AND a.status = ?"} ORDER BY a.created_at DESC, a.id LIMIT 500`)
    .all(...(status === "all" ? [user.id] : [user.id, status]));
  return json({ approvals: rows });
});
