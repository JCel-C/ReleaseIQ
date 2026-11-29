import { getDb } from "@/lib/db";
import { createIncident, listIncidents, RELATIONS, SEVERITIES } from "@/lib/memory/store";
import type { IncidentRelation, Severity } from "@/lib/memory/types";
import { error, json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/incidents → incidents with their linked releases
export const GET = withUser(async (user) => json({ incidents: listIncidents(getDb(), user.id) }));

// POST /api/incidents
// { externalRef, title, severity: SEV1–4, startedAt, resolvedAt?, customerImpactMinutes?, summary?, releases: [{ releaseId, relation }] }
// Upserts by externalRef, so it's safe to re-send from an incident tool webhook.
export const POST = withUser(async (user, req: Request) => {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");
  if (!s("externalRef") || !s("title")) return error("externalRef and title are required");
  if (!SEVERITIES.includes(s("severity") as Severity)) return error(`severity must be one of: ${SEVERITIES.join(", ")}`);
  if (Number.isNaN(Date.parse(s("startedAt")))) return error("startedAt must be an ISO date");
  const db = getDb();
  const links = (Array.isArray(b.releases) ? b.releases : []) as { releaseId?: unknown; relation?: unknown }[];
  for (const l of links) {
    if (!Number.isInteger(l.releaseId) || !RELATIONS.includes(l.relation as IncidentRelation)) return error(`releases[] needs { releaseId: number, relation: ${RELATIONS.join(" | ")} }`);
    const owned = db.prepare(`SELECT 1 FROM releases r JOIN repositories p ON p.id = r.repository_id WHERE r.id = ? AND p.user_id = ?`).get(l.releaseId as number, user.id);
    if (!owned) return error(`Release ${l.releaseId} not found`, 404);
  }
  const id = createIncident(
    db,
    user.id,
    {
      externalRef: s("externalRef").slice(0, 64),
      title: s("title").slice(0, 300),
      severity: s("severity") as Severity,
      startedAt: s("startedAt"),
      resolvedAt: s("resolvedAt") || null,
      customerImpactMinutes: Number.isFinite(b.customerImpactMinutes) ? Math.max(0, Math.round(b.customerImpactMinutes as number)) : null,
      summary: s("summary").slice(0, 2000) || null,
    },
    links.map((l) => ({ releaseId: l.releaseId as number, relation: l.relation as IncidentRelation })),
  );
  return json({ incident: listIncidents(db, user.id).find((i) => i.id === id) }, 201);
});
