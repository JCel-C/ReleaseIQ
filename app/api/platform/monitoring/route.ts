import { getDb } from "@/lib/db";
import { audit } from "@/lib/governance/audit";
import { monitoringStatus } from "@/lib/monitoring";
import { sendAlert } from "@/lib/monitoring/alerts";
import { consoleUrl } from "@/lib/monitoring/capture";
import { runMonitoring } from "@/lib/monitoring/checks";
import { error, json } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";
import { hostingOf, howToSet } from "@/lib/hosting";

export const runtime = "nodejs";

// GET /api/platform/monitoring → alert channel, heartbeat, health checks, open errors (platform admins)
export const GET = withPlatformAdmin(async () => json(monitoringStatus(getDb())));

// POST /api/platform/monitoring { action: "test" | "run" } → send a test alert, or run the checks now
export const POST = withPlatformAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const db = getDb();
  if (body.action === "test") {
    const r = await sendAlert(db, { key: "test", severity: "info", title: "Test alert", text: `${user.login} sent a test alert from the platform console. If you can read this, alerts work.`, url: consoleUrl() }, { force: true });
    audit(db, { userId: user.id, actor: user.login, action: "platform.alert_test", summary: `${user.login} sent a test alert (${r.sent ? "delivered" : r.reason})` });
    if (!r.sent) return error(r.reason === "not-configured" ? `No alert channel yet. ${howToSet("ALERT_WEBHOOK_URL", hostingOf())}.` : `The webhook didn't accept the alert${r.status ? ` (HTTP ${r.status})` : ""}. Check the URL.`, 502);
    return json({ ok: true, status: monitoringStatus(db) });
  }
  if (body.action === "run") {
    await runMonitoring(db);
    return json({ ok: true, status: monitoringStatus(db) });
  }
  return error("Unknown action");
});
