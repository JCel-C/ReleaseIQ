import { getDb } from "@/lib/db";
import { askQuestion, AssistantError } from "@/lib/assistant";
import { error, json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 180;
type Ctx = { params: Promise<{ slug: string }> };

// POST /api/assistant/:slug/ask { question } → { answer } grounded in the change's record.
export const POST = withUser(async (user, req: Request, { params }: Ctx) => {
  const body = (await req.json().catch(() => ({}))) as { question?: unknown };
  if (typeof body.question !== "string") return error("Send a question");
  try {
    return json({ answer: await askQuestion(getDb(), { userId: user.id, login: user.login }, (await params).slug, body.question) });
  } catch (e) {
    if (e instanceof AssistantError) return error(e.message, e.status);
    throw e;
  }
});
