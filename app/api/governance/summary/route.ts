import { getDb } from "@/lib/db";
import { governanceSummary } from "@/lib/governance/store";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/governance/summary → counts for the sidebar badges and dashboard
export const GET = withUser(async (user) => {
  const s = governanceSummary(getDb(), user.id);
  return json({ pendingApprovals: s.pendingApprovals, openChanges: s.openChanges, gates: s.gates });
});
