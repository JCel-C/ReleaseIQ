import { getDb } from "@/lib/db";
import { getRepository } from "@/lib/db/queries";
import { syncRepository } from "@/lib/live/sync";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 120;
type Ctx = { params: Promise<{ id: string }> };

// POST /api/repositories/:id/sync → incremental live sync now (recent PRs, commits, releases + open-PR scoring)
export const POST = withUser(async (user, _req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  const db = getDb();
  if (!id || !getRepository(db, user.id, id)) return error("Repository not found", 404);
  const summary = await syncRepository(id, { reason: "manual", manifests: true }, db);
  // A skipped sync (an ended trial, for example) isn't a success: say why nothing was synced.
  if (summary.status !== "succeeded") return json({ summary, error: summary.error ?? "Couldn't sync" }, summary.status === "failed" ? 502 : 409);
  return json({ summary });
});
