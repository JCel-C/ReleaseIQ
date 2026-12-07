import { getDb } from "@/lib/db";
import { BillingError, startCheckout } from "@/lib/billing";
import { StripeError } from "@/lib/billing/stripe";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/billing/checkout { plan: "team"|"business", interval?: "month"|"year" } → { url } of a Stripe Checkout (admins; works while read-only)
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { plan?: unknown; interval?: unknown };
  try {
    return json(await startCheckout(getDb(), user.id, { login: user.login, email: user.email }, body));
  } catch (e) {
    if (e instanceof BillingError) return error(e.message, e.status);
    if (e instanceof StripeError) return error(`Stripe: ${e.message}`, 502);
    throw e;
  }
});
