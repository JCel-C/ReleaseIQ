# Billing with Stripe

Organisations subscribe to **Team** or **Business** by card on the Organisation page. Stripe hosts the payment pages (Checkout) and the self-service billing page (customer portal), so Release Steward never sees card details. **Enterprise** stays a request: Release Steward sets it up and invoices.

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
| Admin clicks **Subscribe to Team** | `POST /api/billing/checkout` creates the Stripe customer once (metadata `org_id`), then a Checkout Session in subscription mode, and sends the browser to Stripe |
| Payment goes through | Stripe sends `checkout.session.completed` and `customer.subscription.created` to `/api/billing/webhook` |
| Webhook | Signature checked (`STRIPE_WEBHOOK_SECRET`, 5-minute tolerance). The subscription's price maps to a plan; while the subscription is `active` or `trialing`, the organisation's plan is set to it and any plan request is cleared. Everything is in the audit log (actor **Stripe**) |
| Admin clicks **Manage billing** | `POST /api/billing/portal` opens the Stripe customer portal: change plan, update card, invoices, cancel |
| Payment fails | `invoice.payment_failed` → status `past_due`: a yellow banner asks admins to update their card. The organisation stays usable while Stripe retries |
| Subscription ends or stays unpaid | `customer.subscription.deleted` or status `unpaid` → the organisation becomes **read-only** (same as an ended trial: nothing is deleted, syncing pauses). Subscribing again restores it |

Rules worth knowing:

- **Stripe is the source of truth.** Release Steward keeps a copy in `org_billing` (one row per organisation) and a log of processed events in `stripe_events`, so each event is handled once even when Stripe retries.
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
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Copy the signing secret (`whsec_…`).
4. **API key**: a secret key, or better a restricted key with write access to Customers, Checkout Sessions, Customer portal, and read access to Subscriptions and Prices, and write access to Subscription items (seat changes).
5. Put them in `.env.local` and restart (`.\deploy\start.ps1`):

```
STRIPE_SECRET_KEY=sk_live_…
STRIPE_WEBHOOK_SECRET=whsec_…
STRIPE_PRICE_TEAM=price_…
STRIPE_PRICE_BUSINESS=price_…
# optional
STRIPE_PRICE_TEAM_YEARLY=price_…
STRIPE_PRICE_BUSINESS_YEARLY=price_…
STRIPE_AUTOMATIC_TAX=true        # once Stripe Tax is set up
```

Start with test-mode keys (`sk_test_…`, test prices and a test webhook endpoint): the Organisation page says "Stripe test mode" and the card `4242 4242 4242 4242` works. Switch all of them to live values together.

Checkout collects the billing address and lets business customers enter a VAT/tax ID, and accepts promotion codes created in Stripe.

## Code

- `lib/billing/stripe.ts`: configuration, form encoding, a small REST client (no SDK), webhook signature verification (pure).
- `lib/billing/index.ts`: `startCheckout`, `openPortal`, `handleStripeEvent`, `billingState` (for the page; prices cached for an hour).
- `lib/org.ts`: `stateOf(org, usage, now, billing)` adds `billingLapsed` / `paymentIssue`.
- Routes: `app/api/billing/{checkout,portal,webhook}`.
- UI: `components/org/OrganisationView.tsx` (plans with prices, Subscribe, Subscription card, Manage billing), `components/org/OrgBanner.tsx`.
- Tests: `tests/billing.test.mts` (fake Stripe API, no network).
