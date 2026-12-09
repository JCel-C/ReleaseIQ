import { getDb } from "@/lib/db";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { createUploadToken, listUploadTokens, recentUploads, UploadError } from "@/lib/testresults/store";

export const runtime = "nodejs";

// GET /api/testresults/tokens → { tokens, recent } (token values are never returned again)
export const GET = withUser(async (user) => {
  const db = getDb();
  return json({ tokens: user.admin ? listUploadTokens(db, user.id) : [], recent: recentUploads(db, user.id) });
});

// POST /api/testresults/tokens { name } → { token, row } (admins). The token is shown once.
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  try {
    return json(createUploadToken(getDb(), user.id, user.login, typeof body.name === "string" ? body.name : ""), 201);
  } catch (e) {
    if (e instanceof UploadError) return error(e.message, e.status);
    throw e;
  }
});
