import { compile, summarizeMethodology } from "@/lib/methodology";
import { parseDefinitionText, validateDefinition } from "@/lib/methodology/schema";
import { json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/methodologies/validate { text } or { definition } → { ok, errors, preview }. Nothing is saved; use it from CI.
export const POST = withUser(async (_user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { text?: unknown; definition?: unknown };
  const v = typeof body.text === "string" ? parseDefinitionText(body.text, { custom: true }) : validateDefinition(body.definition, { custom: true });
  return json({ ok: v.ok, errors: v.errors, preview: v.ok ? summarizeMethodology(compile(v.def, { custom: true })) : null });
});
