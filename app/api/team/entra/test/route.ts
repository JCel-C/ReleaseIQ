import { getDb } from "@/lib/db";
import { testEntra } from "@/lib/entra/store";
import { error, json, withAdmin } from "@/lib/server/http";
import { TeamError } from "@/lib/team";

export const runtime = "nodejs";

// POST /api/team/entra/test { sendTo? } → check the app registration and sender mailbox; optionally send a test email (admins)
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { sendTo?: unknown };
  try {
    return json(await testEntra(getDb(), user.id, typeof body.sendTo === "string" && body.sendTo.trim() ? body.sendTo.trim() : undefined));
  } catch (e) {
    if (e instanceof TeamError) return error(e.message, e.status);
    throw e;
  }
});
