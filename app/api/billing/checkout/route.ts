import { getDb } from "@/lib/db";
import { BillingError, startCheckout } from "@/lib/billing";
import { stripeConfig, StripeError } from "@/lib/billing/stripe";
import { error, json, withAdmin } from "@/lib/server/http";

export const runtime = "nodejs";

// POST /api/billing/checkout { plan: "team"|"business", interval?: "month"|"year", currency? }
//   → { client_secret, publishable_key } for Stripe's embedded payment form (admins; works while read-only)
export const POST = withAdmin(async (user, req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { plan?: unknown; interval?: unknown; currency?: unknown };
  try {
    const cfg = stripeConfig();
    const { clientSecret } = await startCheckout(getDb(), user.id, { login: user.login, email: user.email }, body, { cfg });
    return json({ client_secret: clientSecret, publishable_key: cfg.publishableKey });
  } catch (e) {
    if (e instanceof BillingError) return error(e.message, e.status);
    if (e instanceof StripeError) return error(`Stripe: ${e.message}`, 502);
    throw e;
  }
});
