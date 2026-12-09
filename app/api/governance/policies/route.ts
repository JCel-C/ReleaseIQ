import { getDb } from "@/lib/db";
import { reviewPending } from "@/lib/deployments";
import { POLICIES, type PolicyMode } from "@/lib/governance/policies";
import { getPolicySettings, governanceSummary, savePolicySetting } from "@/lib/governance/store";
import { error, json, withAdmin, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/governance/policies → catalogue, your settings and how many open changes each policy flags
export const GET = withUser(async (user) => {
  const db = getDb();
  const settings = getPolicySettings(db, user.id);
  const summary = governanceSummary(db, user.id);
  return json({
    policies: POLICIES.map((p) => ({ key: p.key, name: p.name, description: p.description, category: p.category, defaultMode: p.defaultMode, params: p.params, setting: settings.find((s) => s.key === p.key), flagged: summary.violations[p.key] ?? { blocked: 0, warning: 0, action: 0 } })),
    gates: summary.gates,
  });
});

// PUT /api/governance/policies  { key, mode: "block"|"warn"|"off", params?: { … } }
export const PUT = withAdmin(async (user, req: Request) => {
  const b = (await req.json().catch(() => ({}))) as { key?: string; mode?: string; params?: Record<string, unknown> };
  if (!b.key || !POLICIES.some((p) => p.key === b.key)) return error("Unknown policy");
  if (!b.mode || !["block", "warn", "off"].includes(b.mode)) return error("mode must be block, warn or off");
  const params = Object.fromEntries(Object.entries(b.params ?? {}).map(([k, v]) => [k, Number(v)]).filter(([, v]) => Number.isFinite(v)));
  const setting = savePolicySetting(getDb(), user.id, user.login, b.key, b.mode as PolicyMode, params as Record<string, number>);
  void reviewPending(getDb(), user.id).catch(() => undefined); // waiting deployments follow the new policy
  return json({ setting });
});
