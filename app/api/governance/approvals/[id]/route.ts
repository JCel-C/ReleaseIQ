import { getDb } from "@/lib/db";
import { reviewPending } from "@/lib/deployments";
import { decideApproval, GovernanceError } from "@/lib/governance/store";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/governance/approvals/:id  { decision: "approved"|"rejected", comment?: string }
export const POST = withUser(async (user, req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id) return error("Approval not found", 404);
  const b = (await req.json().catch(() => ({}))) as { decision?: string; comment?: string };
  if (b.decision !== "approved" && b.decision !== "rejected") return error("decision must be approved or rejected");
  try {
    const approval = decideApproval(getDb(), user.id, user.login, id, b.decision, b.comment ?? null, { roles: user.roles });
    void reviewPending(getDb(), user.id).catch(() => undefined); // a deployment may have been waiting for this
    return json({ approval });
  } catch (e) {
    if (e instanceof GovernanceError) return error(e.message, e.status);
    throw e;
  }
});
