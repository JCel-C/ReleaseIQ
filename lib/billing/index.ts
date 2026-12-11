import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { publicUrl } from "../live/publicUrl";
import { orgOf, PLAN_BY_ID, usageOf, type Organization, type PlanId } from "../org";
import { priceOf } from "../pricing";
import { planForPrice, priceFor, stripeConfig, stripeRequest, StripeError, type Interval, type PaidPlan, type StripeConfig } from "./stripe";

/**
 * Self-service billing with Stripe Checkout and the Stripe customer portal. Stripe is the source
 * of truth for subscriptions; Release Steward keeps a copy in org_billing (one row per organisation)
 * and sets the organisation's plan from the subscription's price. Webhooks are idempotent
 * (stripe_events). Enterprise stays a request: Release Steward sets it up and invoices.
 */

export class BillingError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface BillingRow {
  orgId: number;
  customerId: string;
  subscriptionId: string | null;
  priceId: string | null;
  plan: PlanId | null;
  interval: Interval | null;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  updatedAt: string;
}

interface Row {
  org_id: number;
  customer_id: string;
  subscription_id: string | null;
  price_id: string | null;
  plan: PlanId | null;
  interval: Interval | null;
  status: string | null;
  current_period_end: string | null;
  cancel_at_period_end: number;
  updated_at: string;
}

const toBilling = (r: Row): BillingRow => ({ orgId: r.org_id, customerId: r.customer_id, subscriptionId: r.subscription_id, priceId: r.price_id, plan: r.plan, interval: r.interval, status: r.status, currentPeriodEnd: r.current_period_end, cancelAtPeriodEnd: !!r.cancel_at_period_end, updatedAt: r.updated_at });

export function billingOf(db: DatabaseSync, orgId: number): BillingRow | null {
  const r = db.prepare(`SELECT * FROM org_billing WHERE org_id = ?`).get(orgId) as unknown as Row | undefined;
  return r ? toBilling(r) : null;
}

/** A subscription that is still running (so a new checkout would double-charge). */
export const LIVE_STATUSES = new Set(["active", "trialing", "past_due", "incomplete"]);

const changed = (ownerId: number, title: string) => publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title, href: "/organisation" });

type Opts = { fetch?: typeof fetch; cfg?: StripeConfig; now?: Date; baseUrl?: string };

function mustOrg(db: DatabaseSync, ownerId: number): Organization {
  const org = orgOf(db, ownerId);
  if (!org) throw new BillingError("Create your organisation first", 404);
  return org;
}

function mustConfig(cfg: StripeConfig) {
  if (!cfg.configured) throw new BillingError("Online payment isn't set up on this Release Steward. Request a plan instead and we'll invoice you.", 503);
}

async function ensureCustomer(db: DatabaseSync, org: Organization, actorEmail: string | null, o: Required<Pick<Opts, "cfg">> & Opts): Promise<string> {
  const existing = billingOf(db, org.id);
  if (existing) return existing.customerId;
  const c = await stripeRequest<{ id: string }>(o.cfg, "POST", "/v1/customers", { name: org.name, email: actorEmail ?? undefined, metadata: { org_id: org.id, org_slug: org.slug } }, { fetch: o.fetch, idempotencyKey: `riq-customer-${org.id}` });
  db.prepare(`INSERT INTO org_billing (org_id, customer_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(org_id) DO NOTHING`).run(org.id, c.id, (o.now ?? new Date()).toISOString());
  return billingOf(db, org.id)!.customerId;
}

const CHECKOUT_CURRENCIES = new Set(["usd", "zar", "gbp"]);

/** People billed: everyone in the organisation, at least the plan's minimum (lib/pricing.ts). */
export function seatsFor(db: DatabaseSync, ownerId: number, plan: unknown): number {
  const people = usageOf(db, ownerId).members;
  const min = typeof plan === "string" ? priceOf(plan as PlanId)?.minPeople ?? 1 : 1;
  return Math.max(1, people, min);
}

/** Start a Stripe Checkout for Team or Business, for everyone in the organisation (per person). Returns the URL to send the browser to. */
export async function startCheckout(db: DatabaseSync, ownerId: number, actor: { login: string; email?: string | null }, input: { plan?: unknown; interval?: unknown; currency?: unknown }, o: Opts = {}): Promise<{ url: string }> {
  const cfg = o.cfg ?? stripeConfig();
  mustConfig(cfg);
  const org = mustOrg(db, ownerId);
  if (org.status === "suspended") throw new BillingError("This organisation is suspended. Contact Release Steward to reactivate it.", 402);
  if (input.plan !== "team" && input.plan !== "business") throw new BillingError("Choose the Team or Business plan. For Enterprise, request it and we'll be in touch.");
  const interval: Interval = input.interval === "year" ? "year" : "month";
  const price = priceFor(cfg, input.plan, interval);
  if (!price) throw new BillingError(`The ${PLAN_BY_ID.get(input.plan)!.name} plan isn't available ${interval === "year" ? "yearly" : "monthly"} yet.`);
  const existing = billingOf(db, org.id);
  if (existing?.subscriptionId && existing.status && LIVE_STATUSES.has(existing.status))
    throw new BillingError("You already have a subscription. Use Manage billing to change plan, update your card or see invoices.", 409);
  const currency = typeof input.currency === "string" && CHECKOUT_CURRENCIES.has(input.currency.toLowerCase()) ? input.currency.toLowerCase() : undefined;
  const quantity = seatsFor(db, org.ownerUserId, input.plan);
  const customer = await ensureCustomer(db, org, actor.email ?? null, { ...o, cfg });
  const base = (o.baseUrl ?? publicUrl()).replace(/\/$/, "");
  const session = await stripeRequest<{ id: string; url: string }>(
    cfg,
    "POST",
    "/v1/checkout/sessions",
    {
      mode: "subscription",
      customer,
      client_reference_id: String(org.id),
      line_items: [{ price: price.priceId, quantity }],
      currency,
      success_url: `${base}/organisation?billing=success`,
      cancel_url: `${base}/organisation?billing=cancelled`,
      allow_promotion_codes: true,
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      tax_id_collection: { enabled: true },
      automatic_tax: cfg.automaticTax ? { enabled: true } : undefined,
      subscription_data: { metadata: { org_id: org.id } },
      metadata: { org_id: org.id, plan: price.plan, interval },
    },
    { fetch: o.fetch },
  );
  audit(db, { userId: ownerId, actor: actor.login, action: "billing.checkout_started", subject: org.name, summary: `Started checkout for the ${PLAN_BY_ID.get(price.plan)!.name} plan (${interval === "year" ? "yearly" : "monthly"}, ${quantity} ${quantity === 1 ? "person" : "people"})`, details: { plan: price.plan, interval, quantity, currency: currency ?? null, session: session.id } });
  return { url: session.url };
}

/** Open the Stripe customer portal (change plan, card, invoices, cancel). */
export async function openPortal(db: DatabaseSync, ownerId: number, actor: string, o: Opts = {}): Promise<{ url: string }> {
  const cfg = o.cfg ?? stripeConfig();
  if (!cfg.secretKey) throw new BillingError("Online payment isn't set up on this Release Steward.", 503);
  const org = mustOrg(db, ownerId);
  const b = billingOf(db, org.id);
  if (!b) throw new BillingError("There's no billing account yet. Choose a plan first.", 404);
  const base = (o.baseUrl ?? publicUrl()).replace(/\/$/, "");
  const s = await stripeRequest<{ url: string }>(cfg, "POST", "/v1/billing_portal/sessions", { customer: b.customerId, return_url: `${base}/organisation` }, { fetch: o.fetch });
  audit(db, { userId: ownerId, actor, action: "billing.portal_opened", subject: org.name, summary: "Opened billing (Stripe customer portal)" });
  return s;
}

// ------------------------------------------------------------------ webhooks

export interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

interface Subscription {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data?: { id?: string; quantity?: number; price?: { id?: string; recurring?: { interval?: string } }; current_period_end?: number }[] };
}

const HANDLED = new Set(["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "invoice.payment_failed", "invoice.paid"]);

function orgForCustomer(db: DatabaseSync, customer: string | null | undefined, metaOrgId?: unknown): { org: Organization; billing: BillingRow | null } | null {
  let orgId: number | null = null;
  if (customer) orgId = (db.prepare(`SELECT org_id FROM org_billing WHERE customer_id = ?`).get(customer) as unknown as { org_id: number } | undefined)?.org_id ?? null;
  if (orgId === null && metaOrgId !== undefined && Number.isInteger(Number(metaOrgId))) orgId = Number(metaOrgId);
  if (orgId === null) return null;
  const r = db.prepare(`SELECT owner_user_id FROM organizations WHERE id = ?`).get(orgId) as unknown as { owner_user_id: number } | undefined;
  if (!r) return null;
  return { org: orgOf(db, r.owner_user_id)!, billing: billingOf(db, orgId) };
}

/** Copy a subscription into org_billing and, while it is in good standing, onto the organisation's plan. */
function applySubscription(db: DatabaseSync, sub: Subscription, cfg: StripeConfig, now: Date, deleted = false): string {
  const found = orgForCustomer(db, sub.customer, sub.metadata?.org_id);
  if (!found) return "ignored: unknown customer";
  const { org } = found;
  // While one subscription is running, events for another (e.g. a duplicate checkout) don't change the plan.
  if (found.billing?.subscriptionId && found.billing.subscriptionId !== sub.id && found.billing.status && LIVE_STATUSES.has(found.billing.status)) return "ignored: not the current subscription";
  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id ?? null;
  const mapped = planForPrice(cfg, priceId);
  const periodEnd = sub.current_period_end ?? item?.current_period_end;
  const status = deleted ? "canceled" : sub.status;
  const interval = mapped?.interval ?? (item?.price?.recurring?.interval === "year" ? "year" : item?.price?.recurring?.interval === "month" ? "month" : null);
  db.prepare(
    `INSERT INTO org_billing (org_id, customer_id, subscription_id, price_id, plan, interval, status, current_period_end, cancel_at_period_end, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id) DO UPDATE SET customer_id = excluded.customer_id, subscription_id = excluded.subscription_id, price_id = excluded.price_id,
       plan = COALESCE(excluded.plan, org_billing.plan), interval = COALESCE(excluded.interval, org_billing.interval), status = excluded.status,
       current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end, updated_at = excluded.updated_at`,
  ).run(org.id, sub.customer, sub.id, priceId, mapped?.plan ?? null, interval, status, periodEnd ? new Date(periodEnd * 1000).toISOString() : null, sub.cancel_at_period_end ? 1 : 0, now.toISOString());

  const before = found.billing;
  const parts: string[] = [];
  if ((status === "active" || status === "trialing") && mapped && org.plan !== mapped.plan) {
    db.prepare(`UPDATE organizations SET plan = ?, requested_plan = NULL, requested_by = NULL, requested_at = NULL, updated_at = ? WHERE id = ?`).run(mapped.plan, now.toISOString(), org.id);
    parts.push(`Plan set to ${PLAN_BY_ID.get(mapped.plan)!.name} by your subscription`);
  } else if ((status === "active" || status === "trialing") && mapped && org.requestedPlan === mapped.plan) {
    db.prepare(`UPDATE organizations SET requested_plan = NULL, requested_by = NULL, requested_at = NULL WHERE id = ?`).run(org.id);
  }
  if (!mapped && priceId) parts.push(`Subscription uses a price Release Steward doesn't recognise (${priceId}); the plan was left as it is`);
  if (before?.status !== status) parts.push(statusSentence(status));
  if (sub.cancel_at_period_end && !before?.cancelAtPeriodEnd && !deleted) parts.push(`Subscription set to end${periodEnd ? ` on ${new Date(periodEnd * 1000).toISOString().slice(0, 10)}` : ""}`);
  if (!sub.cancel_at_period_end && before?.cancelAtPeriodEnd && !deleted) parts.push("Subscription will renew again");
  if (parts.length) {
    audit(db, { userId: org.ownerUserId, actor: "Stripe", action: "billing.subscription_changed", subject: org.name, summary: parts.join("; "), details: { subscription: sub.id, status, plan: mapped?.plan ?? null, priceId } });
    changed(org.ownerUserId, parts[0]);
  }
  return `subscription ${status}`;
}

const statusSentence = (s: string) =>
  ({
    active: "Subscription active",
    trialing: "Subscription active (trial)",
    past_due: "A payment failed; Stripe will retry",
    unpaid: "Subscription unpaid; the organisation is read-only until it's paid",
    canceled: "Subscription ended; the organisation is read-only until a new plan is chosen",
    incomplete: "Subscription waiting for the first payment",
    incomplete_expired: "The first payment didn't complete; the subscription was not started",
    paused: "Subscription paused",
  })[s] ?? `Subscription ${s}`;

async function fetchSubscription(cfg: StripeConfig, id: string, f?: typeof fetch): Promise<Subscription> {
  return stripeRequest<Subscription>(cfg, "GET", `/v1/subscriptions/${encodeURIComponent(id)}`, {}, { fetch: f });
}

/**
 * Keep the subscription's quantity equal to the people in the organisation (at least the plan's
 * minimum). More people: charged for the rest of the period (prorated on the next invoice). Fewer:
 * from the next period, no credit. Call after people are added or removed. Never throws.
 */
export async function syncSeats(db: DatabaseSync, ownerId: number, actor: string, o: Opts = {}): Promise<{ outcome: string; from?: number; to?: number }> {
  try {
    const cfg = o.cfg ?? stripeConfig();
    if (!cfg.secretKey) return { outcome: "billing off" };
    const org = orgOf(db, ownerId);
    if (!org) return { outcome: "no organisation" };
    const b = billingOf(db, org.id);
    if (!b?.subscriptionId || !b.status || !LIVE_STATUSES.has(b.status)) return { outcome: "no subscription" };
    const sub = await fetchSubscription(cfg, b.subscriptionId, o.fetch);
    const item = sub.items?.data?.[0];
    if (!item?.id) return { outcome: "no subscription item" };
    const from = item.quantity ?? 1;
    const to = seatsFor(db, ownerId, b.plan ?? org.plan);
    if (from === to) return { outcome: "unchanged", from, to };
    await stripeRequest(cfg, "POST", `/v1/subscription_items/${encodeURIComponent(item.id)}`, { quantity: to, proration_behavior: to > from ? "create_prorations" : "none" }, { fetch: o.fetch });
    audit(db, { userId: ownerId, actor, action: "billing.seats_changed", subject: org.name, summary: `Subscription changed from ${from} to ${to} ${to === 1 ? "person" : "people"}${to > from ? " (added people are charged for the rest of this period)" : " (from the next billing period)"}`, details: { subscription: sub.id, from, to } });
    return { outcome: "updated", from, to };
  } catch (e) {
    return { outcome: `failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Handle one verified Stripe event. Idempotent: an event id is processed once. */
export async function handleStripeEvent(db: DatabaseSync, event: StripeEvent, o: Opts = {}): Promise<{ outcome: string; duplicate?: boolean }> {
  const cfg = o.cfg ?? stripeConfig();
  const now = o.now ?? new Date();
  if (!event?.id || !event.type) throw new BillingError("Not a Stripe event");
  if (db.prepare(`SELECT 1 FROM stripe_events WHERE id = ?`).get(event.id)) return { outcome: "duplicate", duplicate: true };
  const obj = event.data?.object ?? {};
  let outcome = "ignored";
  let orgId: number | null = null;
  if (HANDLED.has(event.type)) {
    if (event.type === "checkout.session.completed") {
      const customer = obj.customer as string | undefined;
      const ref = (obj.client_reference_id as string | undefined) ?? (obj.metadata as Record<string, string> | undefined)?.org_id;
      const found = orgForCustomer(db, customer, ref);
      if (found && customer && !found.billing) db.prepare(`INSERT INTO org_billing (org_id, customer_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(org_id) DO NOTHING`).run(found.org.id, customer, now.toISOString());
      orgId = found?.org.id ?? null;
      if (found && typeof obj.subscription === "string") outcome = applySubscription(db, await fetchSubscription(cfg, obj.subscription, o.fetch), cfg, now);
      else outcome = found ? "checkout completed" : "ignored: unknown customer";
      if (found) audit(db, { userId: found.org.ownerUserId, actor: "Stripe", action: "billing.checkout_completed", subject: found.org.name, summary: "Checkout completed", details: { session: obj.id } });
    } else if (event.type.startsWith("customer.subscription.")) {
      const sub = obj as unknown as Subscription;
      orgId = orgForCustomer(db, sub.customer, sub.metadata?.org_id)?.org.id ?? null;
      outcome = applySubscription(db, sub, cfg, now, event.type === "customer.subscription.deleted");
    } else {
      // invoice.payment_failed / invoice.paid: refresh the subscription (status moves to past_due / active)
      const found = orgForCustomer(db, obj.customer as string | undefined);
      orgId = found?.org.id ?? null;
      const subId = (obj.subscription as string | undefined) ?? ((obj.parent as { subscription_details?: { subscription?: string } } | undefined)?.subscription_details?.subscription);
      if (found && subId) outcome = applySubscription(db, await fetchSubscription(cfg, subId, o.fetch), cfg, now);
      else outcome = found ? "invoice without subscription" : "ignored: unknown customer";
      if (found && event.type === "invoice.payment_failed")
        audit(db, { userId: found.org.ownerUserId, actor: "Stripe", action: "billing.payment_failed", subject: found.org.name, summary: `A payment of ${money(obj.amount_due, obj.currency)} failed`, details: { invoice: obj.id } });
    }
  }
  db.prepare(`INSERT INTO stripe_events (id, type, org_id, outcome, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).run(event.id, event.type, orgId, outcome, now.toISOString());
  return { outcome };
}

const money = (amount: unknown, currency: unknown) => (typeof amount === "number" && typeof currency === "string" ? new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100) : "an invoice");

// ------------------------------------------------------------------ for the Organisation page

export interface PriceInfo {
  plan: PaidPlan;
  interval: Interval;
  amount: number | null; // minor units
  currency: string | null;
}

export interface BillingState {
  enabled: boolean;
  testMode: boolean;
  prices: PriceInfo[];
  subscription: { plan: PlanId | null; interval: Interval | null; status: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
  hasCustomer: boolean;
  canSubscribe: boolean;
}

const g = globalThis as unknown as { __releaseiqPrices?: { at: number; key: string; prices: PriceInfo[] } };

/** Prices from Stripe (amount, currency), cached for an hour; without network they show without amounts. */
export async function priceList(o: Opts = {}): Promise<PriceInfo[]> {
  const cfg = o.cfg ?? stripeConfig();
  const key = cfg.prices.map((p) => p.priceId).join(",");
  const nowMs = (o.now ?? new Date()).getTime();
  if (g.__releaseiqPrices && g.__releaseiqPrices.key === key && nowMs - g.__releaseiqPrices.at < 3600_000) return g.__releaseiqPrices.prices;
  const prices = await Promise.all(
    cfg.prices.map(async (p) => {
      try {
        const r = await stripeRequest<{ unit_amount: number | null; currency: string }>(cfg, "GET", `/v1/prices/${encodeURIComponent(p.priceId)}`, {}, { fetch: o.fetch });
        return { plan: p.plan, interval: p.interval, amount: r.unit_amount, currency: r.currency };
      } catch {
        return { plan: p.plan, interval: p.interval, amount: null, currency: null };
      }
    }),
  );
  if (prices.every((p) => p.amount !== null)) g.__releaseiqPrices = { at: nowMs, key, prices };
  return prices;
}

export async function billingState(db: DatabaseSync, ownerId: number, o: Opts = {}): Promise<BillingState> {
  const cfg = o.cfg ?? stripeConfig();
  const org = orgOf(db, ownerId);
  const b = org ? billingOf(db, org.id) : null;
  const live = Boolean(b?.subscriptionId && b.status && LIVE_STATUSES.has(b.status));
  return {
    enabled: cfg.configured,
    testMode: cfg.testMode,
    prices: cfg.configured ? await priceList({ ...o, cfg }) : [],
    subscription: b?.subscriptionId ? { plan: b.plan, interval: b.interval, status: b.status, currentPeriodEnd: b.currentPeriodEnd, cancelAtPeriodEnd: b.cancelAtPeriodEnd } : null,
    hasCustomer: Boolean(b),
    canSubscribe: cfg.configured && !live && org?.status !== "suspended",
  };
}

export { StripeError };
