import { getMemory, OUTCOME_STATUSES, setOutcome } from "@/lib/memory/store";
import type { OutcomeStatus } from "@/lib/memory/types";
import { error, json, withUser } from "@/lib/server/http";
import { ownedRelease, type ReleaseCtx } from "../_shared";

export const runtime = "nodejs";

// PUT …/releases/:releaseId/outcome  { status, notes?, deployedAt? } → record the outcome (overrides any inferred one)
export const PUT = withUser(async (user, req: Request, { params }: ReleaseCtx) => {
  const r = await ownedRelease(user.id, params);
  if (!r) return error("Release not found", 404);
  const body = (await req.json().catch(() => ({}))) as { status?: string; notes?: string; deployedAt?: string };
  if (!body.status || !OUTCOME_STATUSES.includes(body.status as OutcomeStatus)) return error(`status must be one of: ${OUTCOME_STATUSES.join(", ")}`);
  if (body.deployedAt && Number.isNaN(Date.parse(body.deployedAt))) return error("deployedAt must be an ISO date");
  setOutcome(r.db, r.releaseId, { status: body.status as OutcomeStatus, notes: body.notes?.slice(0, 2000) ?? null, deployedAt: body.deployedAt ?? null, userId: user.id });
  return json({ memory: getMemory(r.db, user.id, r.releaseId) });
});
