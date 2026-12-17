# Billing with Stripe

Organisations subscribe to **Team** or **Business** by card on the Organisation page. Payment happens in Stripe's embedded payment form, shown on the Organisation page inside Stripe's own frames (Checkout Sessions with `ui_mode: "form"`, set up in Stripe's Checkout Studio), and the self-service billing page is Stripe's customer portal, so Release Steward never sees card details. **Enterprise** stays a request: Release Steward sets it up and invoices.

Without the `STRIPE_*` settings nothing changes: the Organisation page keeps the **Request a plan** flow and platform admins set plans by hand.

## Prices: per person, by plan

The public prices live in `lib/pricing.ts` (the `/pricing` page, its calculator and the Organisation page all read them). Every price is **per person per month**, in **USD, ZAR or GBP**, excluding VAT:

| Plan | USD | ZAR | GBP | Billed for at least |
|---|---|---|---|---|
| Team | $29 | R529 | £23 | 3 people |
| Business | $24 | R439 | £19 | 20 people |
| Enterprise | from $19 | from R349 | from £15 | quoted (100 people as a guide) |

**Yearly billing charges 11 months: month 12 is free.** A person is anyone in the organisation: the owner plus everyone on the Team page.

How seats work in Stripe:

- Checkout sends `quantity` = people in the organisation, at least the plan's minimum (`seatsFor`), and the currency the admin chose.
- Adding or removing someone on the Team page updates the subscription's quantity in the background (`syncSeats`, from `lib/billing/seats.ts`). Added people are charged for the rest of the current period (`proration_behavior=create_prorations`); removed people stop from the next period (`none`). Every change is in the audit log (`billing.seats_changed`). A failure is reported to monitoring and never blocks the team change.
- The Platform console's recurring revenue multiplies each subscription's price by the people it bills.

If you change a price, change it in `lib/pricing.ts` **and** in Stripe, together.

## How it works

| Step | What happens |
|---|---|
| Admin clicks **Subscribe to Team** | `POST /api/billing/checkout` creates the Stripe customer once (metadata `org_id`), then a Checkout Session in subscription mode with `ui_mode: "form"`, and answers with its `client_secret` and the publishable key. The page loads Stripe.js from `js.stripe.com` (`components/org/CheckoutForm.tsx`) and shows the payment form; when the payment goes through, Stripe sends the browser to `/organisation?billing=success` (`return_url`) |
| Payment goes through | Stripe sends `checkout.session.completed` and `customer.subscription.created` to `/api/billing/webhook` |
| Webhook | Signature checked (`STRIPE_WEBHOOK_SECRET`, 5-minute tolerance). The subscription's price maps to a plan; while the subscription is `active` or `trialing`, the organisation's plan is set to it and any plan request is cleared. Everything is in the audit log (actor **Stripe**) |
| Admin clicks **Manage billing** | `POST /api/billing/portal` opens the Stripe customer portal: change plan, update card, invoices, cancel |
| Payment fails | `invoice.payment_failed` → status `past_due`: a yellow banner asks admins to update their card. The organisation stays usable while Stripe retries |
| Dispute, refund or early fraud warning | `charge.dispute.created`, `charge.refunded`, `radar.early_fraud_warning.created` → recorded in the organisation's audit log (`billing.dispute_opened`, `billing.refunded`, `billing.fraud_warning`). Disputes and fraud warnings also alert the platform team (`ALERT_WEBHOOK_URL`); respond in the Stripe Dashboard |
| Subscription ends or stays unpaid | `customer.subscription.deleted` or status `unpaid` → the organisation becomes **read-only** (same as an ended trial: nothing is deleted, syncing pauses). Subscribing again restores it |

Rules worth knowing:

- **Stripe is the source of truth.** Release Steward keeps a copy in `org_billing` (one row per organisation) and a log of processed events in `stripe_events`, so each event is handled once even when Stripe retries.
- **The current state, not the event's copy.** Events can arrive late, twice or out of order, so for every subscription and invoice event the subscription is fetched from Stripe and that is what's stored. An old "updated" event arriving after a cancellation can't bring the subscription back.
- **All or nothing.** The change and the "processed" mark are written in one transaction. If anything fails first (Stripe unreachable, a bug), nothing is recorded, the webhook answers 500 and Stripe's retry processes the event in full.
- **One checkout per click.** Checkout sessions are created with an idempotency key built from the organisation and the request, per 10 minutes, so a double click or a retried request gets the same session back.
- **Plan changes in the portal keep the minimum.** When the plan changes (for example Team → Business in the portal), the quantity is brought up to the new plan's minimum straight away (`syncSeats`).
- **A plan set by Release Steward wins.** When a platform admin sets a plan by hand (e.g. invoiced Enterprise), a lapsed or failing subscription no longer makes the organisation read-only (its billing status becomes `manual`).
- **One subscription at a time.** Checkout is refused while a subscription is running; changes go through Manage billing. Events for any other subscription don't change the plan.
- **Unknown prices don't change the plan.** If a subscription uses a price that isn't in the settings below, the plan is left alone and the audit log says so.
- Billing routes work while the organisation is read-only, so an organisation can always pay its way back.

## Set up

1. **Products and prices** (Stripe Dashboard → Product catalogue): create *Release Steward Team* and *Release Steward Business*. Give each a recurring **per-unit** price (one unit = one person):
   - monthly: the USD amount per person (Team $29, Business $24), with **currency options** for ZAR and GBP (R529 / £23, R439 / £19);
   - yearly: 11 × the monthly amount per person (Team $319 / R5,819 / £253; Business $264 / R4,829 / £209), with the same currency options.
   Copy the price IDs (`price_…`). Older flat-rate prices still map to a plan but would bill per person once seats change, so replace them.
2. **Customer portal** (Settings → Billing → Customer portal): turn on updating payment methods, invoices, cancellation (at period end) and switching between the Team and Business prices. Leave *update quantities* off: Release Steward sets the quantity from the Team page.
3. **Webhook endpoint** (Developers → Webhooks → Add endpoint): `https://<your Release Steward>/api/billing/webhook`, events:
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `charge.dispute.created`, `charge.refunded`, `radar.early_fraud_warning.created`. Set the endpoint's **API version** to the one Release Steward uses (`STRIPE_API_VERSION` in `lib/billing/stripe.ts`, currently `2026-11-18.endive`). Copy the signing secret (`whsec_…`).
4. **API key**: a restricted key (not a full secret key) with write access to Customers, Checkout Sessions, Customer portal and Subscription items (seat changes), and read access to Subscriptions, Prices and Charges (disputes and fraud warnings).
5. **Failed payments** (Settings → Billing → Revenue recovery): turn on Smart Retries, the failed-payment emails and automatic card updates. No code needed; Release Steward follows the subscription's status.
6. Put them in `.env.local` and restart (`.\deploy\start.ps1`):

```
STRIPE_SECRET_KEY=sk_live_…
STRIPE_PUBLISHABLE_KEY=pk_live_…
STRIPE_WEBHOOK_SECRET=whsec_…
STRIPE_PRICE_TEAM=price_…
STRIPE_PRICE_BUSINESS=price_…
# optional
STRIPE_PRICE_TEAM_YEARLY=price_…
STRIPE_PRICE_BUSINESS_YEARLY=price_…
```

Start with test-mode keys (`sk_test_…`, test prices and a test webhook endpoint): the Organisation page says "Stripe test mode" and the card `4242 4242 4242 4242` works. Switch all of them to live values together.

The form's settings come from Checkout Studio and are fixed in `startCheckout`: billing address `auto` (asked for only when needed), no phone number, a card always collected, automatic tax off, and the label `custom_embedded_web_0001` (`integration_identifier`) to find these sessions in the Dashboard. It accepts promotion codes created in Stripe, and new subscriptions use Stripe's *flexible* billing mode. It doesn't ask for a VAT/tax ID; customers can add one later in the customer portal.

The content security policy allows Stripe.js and nothing else from Stripe: `js.stripe.com` (script and frames), `hooks.stripe.com` (3D Secure frames), `api.stripe.com` (its calls), images from `*.stripe.com`, and the Payment Request permission for `js.stripe.com` (wallets) (`lib/server/securityHeaders.ts`).

### Tax

Stripe Tax only collects tax where the business has an **active registration**; with none, `automatic_tax` adds nothing and raises no error. So:

1. Tax → Settings: set the head office address and leave tax collection off; Stripe then monitors thresholds for free and warns when sales in a country or state approach the point where registration is needed.
2. Give both products the product tax code your accountant confirms. The usual choice for this product is *Software as a service (SaaS) - business use* (`txcd_10103001`); see Stripe's [tax code list](https://docs.stripe.com/tax/tax-codes).
3. Decide whether the per-person prices include tax or have tax added (each price's *tax behaviour*); for business customers, tax added on top is usual.
4. Once registered (for example for South African VAT), add the registration in Tax → Registrations, then turn automatic tax on in Checkout Studio and set `automatic_tax` to match in `startCheckout` (it's off, as set up in Studio). Existing subscriptions keep their old setting until they're moved over with Stripe's tax migration tool.

## Code

- `lib/billing/stripe.ts`: configuration, form encoding, a small REST client (no SDK), webhook signature verification (pure).
- `lib/billing/index.ts`: `startCheckout`, `openPortal`, `handleStripeEvent`, `billingState` (for the page; prices cached for an hour).
- `lib/org.ts`: `stateOf(org, usage, now, billing)` adds `billingLapsed` / `paymentIssue`.
- Routes: `app/api/billing/{checkout,portal,webhook}`.
- UI: `components/org/OrganisationView.tsx` (plans with prices, Subscribe, Subscription card, Manage billing), `components/org/OrgBanner.tsx`.
- Tests: `tests/billing.test.mts` (fake Stripe API, no network).
