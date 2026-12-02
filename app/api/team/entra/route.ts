import { getDb } from "@/lib/db";
import { getEntraSettings, msRedirectUri, removeEntraSettings, saveEntraSettings } from "@/lib/entra/store";
import { githubConfig } from "@/lib/server/config";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { TeamError } from "@/lib/team";

export const runtime = "nodejs";

// GET /api/team/entra → the workspace's Microsoft Entra settings (never the client secret) and the redirect URI to register
export const GET = withUser(async (user) => json({ settings: getEntraSettings(getDb(), user.id), redirectUri: msRedirectUri(githubConfig().appUrl) }));

// POST /api/team/entra { tenant, clientId, secret?, sender } (admins). Omitting secret keeps the stored one.
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON settings");
  try {
    return json({ settings: saveEntraSettings(getDb(), user.id, user.login, body) });
  } catch (e) {
    if (e instanceof TeamError) return error(e.message, e.status);
    throw e;
  }
});

// DELETE /api/team/entra (admins)
export const DELETE = withAdmin(async (user) => {
  try {
    removeEntraSettings(getDb(), user.id, user.login);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof TeamError) return error(e.message, e.status);
    throw e;
  }
});
