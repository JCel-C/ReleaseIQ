import { getDb } from "@/lib/db";
import { toCsv } from "@/lib/delivery";
import { audit, listAudit, verifyAuditChain } from "@/lib/governance/audit";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/governance/audit?action=approval&q=…&repositoryId=…&limit=…&format=json|csv
// GET /api/governance/audit?verify=1 → recompute the hash chain
export const GET = withUser(async (user, req: Request) => {
  const db = getDb();
  const u = new URL(req.url);
  if (u.searchParams.get("verify")) return json({ verification: verifyAuditChain(db) });
  const rows = listAudit(db, {
    userId: user.id,
    action: u.searchParams.get("action") ?? undefined,
    q: u.searchParams.get("q") ?? undefined,
    repositoryId: Number(u.searchParams.get("repositoryId")) || undefined,
    limit: Number(u.searchParams.get("limit")) || (u.searchParams.get("format") === "csv" ? 5000 : 200),
    beforeId: Number(u.searchParams.get("before")) || undefined,
  });
  if (u.searchParams.get("format") === "csv") {
    audit(db, { userId: user.id, actor: user.login, action: "document.audit_export", summary: `Exported ${rows.length} audit events as CSV` });
    const csv = toCsv(["id", "at", "actor", "action", "subject", "summary", "details", "prev_hash", "hash"], rows.map((r) => [r.id, r.at, r.actor, r.action, r.subject, r.summary, r.details, r.prev_hash, r.hash]));
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="releasesteward-audit-log-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
  }
  return json({ events: rows });
});
