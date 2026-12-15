import { getDb } from "@/lib/db";
import { AiKeyError, aiState, removeAiProvider, saveAiProvider } from "@/lib/assistant";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/org/ai → the AI state with the organisation's provider (never the key).
export const GET = withAdmin(async (user) => json({ state: aiState(getDb(), user.id) }));

// PUT /api/org/ai { provider, apiKey?, model?, endpoint?, dailyLimit? } → tests the key with a tiny call, then saves it.
export const PUT = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const db = getDb();
  try {
    await saveAiProvider(db, { userId: user.id, login: user.login }, body);
    return json({ state: aiState(db, user.id) });
  } catch (e) {
    if (e instanceof AiKeyError) return error(e.message, e.status);
    throw e;
  }
});

// DELETE /api/org/ai → removes the key; AI analysis stops until one is added again.
export const DELETE = withAdmin(async (user) => {
  const db = getDb();
  removeAiProvider(db, { userId: user.id, login: user.login });
  return json({ state: aiState(db, user.id) });
});
