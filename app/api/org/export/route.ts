import { getDb } from "@/lib/db";
import { privacyErrors, zipResponse } from "@/lib/privacy/http";
import { withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";

// GET /api/org/export → a ZIP of all the organisation's data (admins; also while read-only)
export const GET = withAdmin(async (user) => privacyErrors(() => zipResponse(getDb(), user.id, user.login)));
