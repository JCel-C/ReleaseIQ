import { getDb } from "@/lib/db";
import { listOrgs } from "@/lib/org";
import { json } from "@/lib/server/http";
import { withPlatformAdmin } from "@/lib/server/platform";

export const runtime = "nodejs";

// GET /api/platform/orgs → every organisation with plan, usage and status (platform admins only)
export const GET = withPlatformAdmin(async () => json({ organisations: listOrgs(getDb()) }));
