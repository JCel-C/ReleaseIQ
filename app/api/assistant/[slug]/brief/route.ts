import { getDb } from "@/lib/db";
import { AssistantError, generateBrief } from "@/lib/assistant";
import { error, json, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 180;
type Ctx = { params: Promise<{ slug: string }> };

// POST /api/assistant/:slug/brief { refresh?: boolean } → the AI brief (reused while the assessment is unchanged).
export const POST = withUser(async (user, req: Request, { params }: Ctx) => {
  const body = (await req.json().catch(() => ({}))) as { refresh?: unknown };
  try {
    return json({ brief: await generateBrief(getDb(), { userId: user.id, login: user.login }, (await params).slug, { force: body.refresh === true }) });
  } catch (e) {
    if (e instanceof AssistantError) return error(e.message, e.status);
    throw e;
  }
});
