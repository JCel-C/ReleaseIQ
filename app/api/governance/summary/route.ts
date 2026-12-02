import { getDb } from "@/lib/db";
import { governanceSummary } from "@/lib/governance/store";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/governance/summary → counts for the sidebar badges and dashboard
export const GET = withUser(async (user) => {
  const s = governanceSummary(getDb(), user.id, user.roles);
  return json({ pendingApprovals: s.pendingApprovals, pendingForMe: s.pendingForMe, openChanges: s.openChanges, gates: s.gates });
}, { background: true });
