import { getDb } from "@/lib/db";
import { BillingError, openPortal } from "@/lib/billing";
import { StripeError } from "@/lib/billing/stripe";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/billing/portal → { url } of the Stripe customer portal (admins; works while read-only)
export const POST = withAdmin(async (user) => {
  try {
    return json(await openPortal(getDb(), user.id, user.login));
  } catch (e) {
    if (e instanceof BillingError) return error(e.message, e.status);
    if (e instanceof StripeError) return error(`Stripe: ${e.message}`, 502);
    throw e;
  }
});
