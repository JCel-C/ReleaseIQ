# Stripe integration: what's left to do

Release Steward takes payment with Stripe's **embedded payment form** (Checkout Sessions with `ui_mode: "form"`, set up in Checkout Studio). The form opens on the Organisation page when an admin clicks **Subscribe to Team** or **Subscribe to Business**. Background and the full set-up: [docs/BILLING.md](docs/BILLING.md).

## Values to replace

The Checkout Session call has **no placeholder values**. `mode`, `return_url` and `line_items` already hold real values:

**Files containing the Checkout Session call:**
- [lib/billing/index.ts](lib/billing/index.ts) (`startCheckout`)

| Field | Current value | What to set |
|-------|---------------|-------------|
| mode | `subscription` | Nothing: Team and Business are recurring per-person plans. |
| return_url | `<PUBLIC_URL>/organisation?billing=success` | Nothing: the Organisation page shows "your payment went through" on return. It comes from `PUBLIC_URL`. |
| line_items[].price | from `STRIPE_PRICE_TEAM`, `STRIPE_PRICE_TEAM_YEARLY`, `STRIPE_PRICE_BUSINESS`, `STRIPE_PRICE_BUSINESS_YEARLY` | Your live per-person Price IDs (see Setup). The quantity is the number of people, at least the plan's minimum. |

## Configured parameters

These were set up in Checkout Studio and are already in the code.

**Files containing these parameters:**
- [lib/billing/index.ts](lib/billing/index.ts) (server: Checkout Session)
- [components/org/CheckoutForm.tsx](components/org/CheckoutForm.tsx) (browser: Stripe.js, appearance)

| Parameter | Value |
|-----------|-------|
| ui_mode | `form` |
| billing_address_collection | `auto` |
| phone_number_collection | `{ enabled: false }` |
| automatic_tax | `{ enabled: false }` |
| payment_method_collection | `always` |
| submit_type | `auto` |
| integration_identifier | `custom_embedded_web_0001` |
| appearance | theme `stripe`, labels `auto`, inputs `spaced`, primary `#0570de`, radius `4px` (as in Studio) |

**Removed from the call:**
- `success_url` and `cancel_url`: these only apply to Stripe's hosted page. `return_url` replaces them.
- `tax_id_collection: { enabled: true }`: the Studio set-up doesn't collect tax IDs, so customers no longer enter a VAT number at checkout. They can add one in the customer portal. To collect it at checkout again, turn it on in Checkout Studio and add it back in `startCheckout`.

**Kept as they were:** `customer`, `client_reference_id`, `currency`, `allow_promotion_codes`, `customer_update`, `subscription_data` (org id and flexible billing mode), `metadata`, and the idempotency key.

## Setup

1. **Environment variables.** Add these to `.env.local` locally, and to Key Vault in production with `set-secrets.ps1 -Set`:
   - `STRIPE_PUBLISHABLE_KEY` (new; `pk_test_…` / `pk_live_…`). This key is public, so the browser receives it. Without it, the plans only offer **Request**.
   - `STRIPE_SECRET_KEY`, a restricted key. [docs/BILLING.md](docs/BILLING.md) lists its permissions.
   - `STRIPE_WEBHOOK_SECRET`.
   - `STRIPE_PRICE_TEAM`, `STRIPE_PRICE_BUSINESS` and the optional `_YEARLY` versions.
   - `STRIPE_AUTOMATIC_TAX` is no longer used. Tax at checkout now follows the Checkout Studio setting.
2. **Webhook endpoint.** Point it at `https://<your URL>/api/billing/webhook` and set its API version to `2026-11-18.endive`. [docs/BILLING.md](docs/BILLING.md) has the list of events.
3. **Content security policy.** It already allows Stripe.js: `js.stripe.com`, `*.js.stripe.com`, `hooks.stripe.com` (3D Secure), `api.stripe.com`, and images from `*.stripe.com`. See [lib/server/securityHeaders.ts](lib/server/securityHeaders.ts). Nothing to do unless you add more Stripe products.
4. **Dependencies.** None. Stripe.js loads from `https://js.stripe.com/dahlia/stripe.js` at run time, as PCI rules require, and the server uses the existing REST client.

## New files

- [components/org/CheckoutForm.tsx](components/org/CheckoutForm.tsx): loads Stripe.js, mounts the form and handles the confirm step.

## How it works

1. An admin chooses the currency, monthly or yearly, and then **Subscribe**.
2. `POST /api/billing/checkout` creates the Checkout Session and returns `{ client_secret, publishable_key }`.
3. `CheckoutForm` calls `Stripe(pk).initCheckoutFormSdk({ clientSecret, appearance })`, then `createForm({ layout: "expanded" })`, mounts the form and confirms on the form's `confirm` event.
4. Once the payment goes through, Stripe sends the browser to `return_url`. The `checkout.session.completed` and `customer.subscription.*` webhooks set the plan, as before.

## Testing

- Use test keys (`sk_test_…`, `pk_test_…`); the Organisation page then shows "Stripe test mode".
- Test cards:
  - `4242 4242 4242 4242`: succeeds.
  - `4000 0025 0000 3155`: asks for 3D Secure.
  - `4000 0000 0000 9995`: declined.
  - Use any future expiry date and any CVC.
- Run the automated tests with `npm test`. `tests/billing.test.mts` checks the session parameters and `tests/hardening.test.mts` checks the CSP.

## Next steps

- Decide whether VAT/tax IDs should be collected at checkout. If yes, turn them on in Checkout Studio and add `tax_id_collection` back.
- When you're registered for VAT, turn automatic tax on in Checkout Studio and in `startCheckout`. [docs/BILLING.md](docs/BILLING.md) covers this under Tax.
- Fulfilment and order tracking are already handled. The webhooks set the plan, `org_billing` keeps the subscription, and the audit log records every change.

## Resources

- https://support.stripe.com
- https://docs.stripe.com/mcp
