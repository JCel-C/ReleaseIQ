import { getDb } from "@/lib/db";
import { BLOCKS, ENVIRONMENTS, METHODOLOGIES, METRICS, summarizeMethodology } from "@/lib/methodology";
import { listCustom, MethodologyError, saveCustom, usageOf } from "@/lib/methodology/custom";
import { POLICIES } from "@/lib/governance/policies";
import { APPROVAL_ROLES } from "@/lib/roles";
import { error, json, withAdmin, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/methodologies → built-ins, the organisation's own (latest versions, with usage) and the building-block catalogue
export const GET = withUser(async (user) => {
  const db = getDb();
  return json({
    builtins: METHODOLOGIES.map(summarizeMethodology),
    custom: listCustom(db, user.id).map((c) => ({ ...c, usage: usageOf(db, user.id, c.id) })),
    catalog: {
      blocks: BLOCKS.map((b) => ({ id: b.id, label: b.label, description: b.description, params: b.params, why: b.why })),
      metrics: METRICS.map((m) => ({ id: m.id, label: m.label, unit: m.unit })),
      roles: APPROVAL_ROLES,
      environments: ENVIRONMENTS,
      policies: POLICIES.map((p) => ({ key: p.key, name: p.name, params: p.params })),
    },
  });
});

// POST /api/methodologies { text } (YAML/JSON) or { definition }, plus source? and note? (admins)
// A new id creates the methodology; an existing id publishes a new version.
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send { text } with YAML or JSON, or { definition }");
  try {
    return json(saveCustom(getDb(), user.id, user.login, body), 201);
  } catch (e) {
    if (e instanceof MethodologyError) return error(e.message, e.status, { errors: e.errors });
    throw e;
  }
});
