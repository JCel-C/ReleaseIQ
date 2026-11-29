import { getDb } from "@/lib/db";
import { compareReleases } from "@/lib/memory/store";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/memory/compare?a=<releaseId>&b=<releaseId> → side-by-side comparison of two remembered releases
export const GET = withUser(async (user, req: Request) => {
  const url = new URL(req.url);
  const a = parseId(url.searchParams.get("a") ?? "");
  const b = parseId(url.searchParams.get("b") ?? "");
  if (!a || !b) return error("Provide ?a=<releaseId>&b=<releaseId>");
  const result = compareReleases(getDb(), user.id, a, b);
  if (!result) return error("One or both releases have no memory yet", 404);
  return json(result);
});
