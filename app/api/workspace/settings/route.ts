import { getDb } from "@/lib/db";
import { error, json, withAdmin, withUser } from "@/lib/server/http";
import { getSettings, saveSettings, SettingsError } from "@/lib/workspace";

export const runtime = "nodejs";

// GET /api/workspace/settings → { currency, defaultMethodology, costByCriticality }
export const GET = withUser(async (user) => json({ settings: getSettings(getDb(), user.id) }));

// PUT /api/workspace/settings { currency?, defaultMethodology?, costByCriticality?: { high?, medium?, low? } } (admins)
export const PUT = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send JSON settings");
  try {
    return json({ settings: saveSettings(getDb(), user.id, user.login, body) });
  } catch (e) {
    if (e instanceof SettingsError) return error(e.message, e.status);
    throw e;
  }
});
