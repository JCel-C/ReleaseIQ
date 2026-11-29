import { getDb } from "@/lib/db";
import { listMemory, similarForFeatures } from "@/lib/memory/store";
import type { ReleaseFeatures } from "@/lib/memory/types";
import { error, json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/memory/similar  { features: ReleaseFeatures, tag?, limit? }
// Compare a candidate release (e.g. not yet imported) against your release memory.
// Returns 404 when the candidate's service has no history in memory, so the UI can fall back.
export const POST = withUser(async (user, req: Request) => {
  const b = (await req.json().catch(() => ({}))) as { features?: ReleaseFeatures; tag?: string; limit?: number };
  const f = b.features;
  if (!f || typeof f.service !== "string" || typeof f.categories !== "object" || !Array.isArray(f.riskRules)) return error("features { service, categories, riskRules, components, commits, pulls, … } required");
  const memory = listMemory(getDb(), user.id);
  if (!memory.some((m) => m.service === f.service)) return error(`No release memory for "${f.service}" yet`, 404);
  return json(similarForFeatures(f, memory, { tag: b.tag, limit: Math.min(20, b.limit ?? 5), origin: "github" }));
});
