// Stripe billing: form encoding, webhook signatures, checkout and the customer portal, and the
// webhook flow that maps subscriptions to plans (active → plan, past_due → warning, ended →
// read-only, manual override). In-memory SQLite and a fake Stripe API: no network.
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://releaseiq.example.test";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";
const ENV = {
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_PUBLISHABLE_KEY: "pk_test_fake",
  STRIPE_WEBHOOK_SECRET: "whsec_fake_secret",
  STRIPE_PRICE_TEAM: "price_team_m",
  STRIPE_PRICE_BUSINESS: "price_biz_m",
  STRIPE_PRICE_TEAM_YEARLY: "price_team_y",
};
Object.assign(process.env, ENV);

type Call = { method: string; path: string; body: URLSearchParams; headers: Record<string, string> };
const calls: Call[] = [];
const subs = new Map<string, Record<string, unknown>>();
let customerSeq = 0;
const fakeStripe = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  assert.equal(url.host, "api.stripe.com", `unexpected host ${url.host}`);
  const method = init?.method ?? "GET";
  const body = new URLSearchParams(method === "POST" ? String(init?.body ?? "") : url.search);
  calls.push({ method, path: url.pathname, body, headers: init?.headers as Record<string, string> });
  const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  if (url.pathname === "/v1/customers") return ok({ id: `cus_${++customerSeq}` });
  if (url.pathname === "/v1/checkout/sessions") return ok({ id: "cs_1", client_secret: "cs_1_secret_abc", url: null });
  if (url.pathname === "/v1/billing_portal/sessions") return ok({ url: "https://billing.stripe.com/p/session/1" });
  const item = url.pathname.match(/^\/v1\/subscription_items\/(.+)$/);
  if (item && method === "POST") return ok({ id: item[1], quantity: Number(body.get("quantity")) });
  const sub = url.pathname.match(/^\/v1\/subscriptions\/(.+)$/);
  if (sub) return subs.has(sub[1]) ? ok(subs.get(sub[1])) : ok({ error: { message: "No such subscription" } }, 404);
  const charge = url.pathname.match(/^\/v1\/charges\/(.+)$/);
  if (charge) return ok({ id: charge[1], customer: "cus_1" });
  const price = url.pathname.match(/^\/v1\/prices\/(.+)$/);
  if (price) return ok({ id: price[1], unit_amount: price[1].includes("biz") ? 99900 : price[1].endsWith("_y") ? 290000 : 29900, currency: "gbp" });
  return ok({ error: { message: "Not found" } }, 404);
}) as typeof fetch;
globalThis.fetch = fakeStripe;

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const org = await import("../lib/org");
const stripe = await import("../lib/billing/stripe");
const billing = await import("../lib/billing");
const { listAudit } = await import("../lib/governance/audit");

const db = getDb();
const NOW = new Date("2026-12-07T10:00:00Z");
const owner = q.upsertUser(db, { id: 2201, login: "acme-owner", name: "Acme Owner", email: "owner@acme.test", avatar_url: "" });
const acme = org.createOrg(db, owner.id, owner.login, { name: "Acme Bank" }, NOW);
const cfg = stripe.stripeConfig(ENV);

const subscription = (id: string, o: { status?: string; price?: string; cancel?: boolean; customer?: string } = {}) => ({
  id,
  object: "subscription",
  customer: o.customer ?? billing.billingOf(db, acme.id)!.customerId,
  status: o.status ?? "active",
  cancel_at_period_end: o.cancel ?? false,
  metadata: { org_id: String(acme.id) },
  items: { data: [{ price: { id: o.price ?? "price_team_m", recurring: { interval: "month" } }, current_period_end: Math.floor(Date.parse("2027-01-07T10:00:00Z") / 1000) }] },
});
let evSeq = 0;
const event = (type: string, object: Record<string, unknown>) => ({ id: `evt_${++evSeq}`, type, data: { object } });
/** A subscription event as Stripe sends it: Stripe's own copy (what the handler fetches) changes first. */
const subEvent = (type: string, sub: Record<string, unknown> & { id: string }) => {
  subs.set(sub.id, sub);
  return event(type, sub);
};
const state = (at = NOW) => org.orgState(db, owner.id, at)!.state;

test("config: needs a key, a webhook secret and a price; knows test mode and maps prices to plans", () => {
  assert.equal(stripe.stripeConfig({}).configured, false);
  assert.equal(stripe.stripeConfig({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_PRICE_TEAM: "p" }).configured, false);
  assert.equal(stripe.stripeConfig({ ...ENV, STRIPE_PUBLISHABLE_KEY: "" }).configured, false, "the payment form needs the publishable key");
  assert.equal(cfg.publishableKey, "pk_test_fake");
  assert.equal(cfg.configured, true);
  assert.equal(cfg.testMode, true);
  assert.equal(stripe.stripeConfig({ ...ENV, STRIPE_SECRET_KEY: "sk_live_x" }).testMode, false);
  assert.deepEqual(stripe.planForPrice(cfg, "price_team_y"), { plan: "team", interval: "year", priceId: "price_team_y" });
  assert.equal(stripe.planForPrice(cfg, "price_other"), null);
  assert.equal(stripe.priceFor(cfg, "business", "year"), null);
});

test("form encoding matches Stripe's nested style", () => {
  assert.equal(
    stripe.formEncode({ mode: "subscription", line_items: [{ price: "p_1", quantity: 1 }], metadata: { org_id: 7 }, skip: undefined, automatic_tax: { enabled: true } }),
    "mode=subscription&line_items%5B0%5D%5Bprice%5D=p_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Borg_id%5D=7&automatic_tax%5Benabled%5D=true",
  );
});

test("webhook signatures: valid, tampered, wrong secret, stale, malformed, several v1 values", () => {
  const payload = JSON.stringify({ id: "evt_x" });
  const t = Math.floor(NOW.getTime() / 1000);
  const header = stripe.signStripePayload(payload, "whsec_a", t);
  assert.deepEqual(stripe.verifyStripeSignature(payload, header, "whsec_a", NOW.getTime()), { ok: true });
  assert.equal(stripe.verifyStripeSignature(payload + " ", header, "whsec_a", NOW.getTime()).ok, false);
  assert.equal(stripe.verifyStripeSignature(payload, header, "whsec_b", NOW.getTime()).ok, false);
  assert.deepEqual(stripe.verifyStripeSignature(payload, header, "whsec_a", NOW.getTime() + 301_000), { ok: false, reason: "timestamp outside tolerance" });
  assert.deepEqual(stripe.verifyStripeSignature(payload, "nonsense", "whsec_a", NOW.getTime()), { ok: false, reason: "malformed signature" });
  assert.deepEqual(stripe.verifyStripeSignature(payload, null, "whsec_a"), { ok: false, reason: "missing signature" });
  const rolled = `t=${t},v1=${"0".repeat(64)},${header.split(",")[1]}`; // during secret rotation Stripe sends two
  assert.equal(stripe.verifyStripeSignature(payload, rolled, "whsec_a", NOW.getTime()).ok, true);
});

test("checkout: checks the plan, creates the customer once, and sends the right session to Stripe", async () => {
  await assert.rejects(billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "enterprise" }, { cfg, now: NOW }), /Team or Business/);
  await assert.rejects(billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "business", interval: "year" }, { cfg, now: NOW }), /isn't available yearly/);
  await assert.rejects(billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "team" }, { cfg: stripe.stripeConfig({}), now: NOW }), (e: Error & { status?: number }) => e.status === 503);

  calls.length = 0;
  const r = await billing.startCheckout(db, owner.id, { login: owner.login, email: owner.email }, { plan: "team", interval: "year" }, { cfg, now: NOW });
  assert.equal(r.clientSecret, "cs_1_secret_abc");
  const [cust, session] = calls;
  assert.equal(cust.path, "/v1/customers");
  assert.equal(cust.body.get("metadata[org_id]"), String(acme.id));
  assert.equal(cust.headers["Idempotency-Key"], `riq-customer-${acme.id}`);
  assert.equal(cust.headers.Authorization, "Bearer sk_test_fake");
  assert.equal(session.path, "/v1/checkout/sessions");
  assert.equal(session.body.get("mode"), "subscription");
  assert.equal(session.body.get("customer"), "cus_1");
  assert.equal(session.body.get("line_items[0][price]"), "price_team_y");
  assert.equal(session.body.get("client_reference_id"), String(acme.id));
  assert.equal(session.body.get("subscription_data[metadata][org_id]"), String(acme.id));
  // Embedded payment form, as set up in Checkout Studio
  assert.equal(session.body.get("ui_mode"), "form");
  assert.equal(session.body.get("return_url"), "https://releaseiq.example.test/organisation?billing=success");
  assert.equal(session.body.get("success_url"), null);
  assert.equal(session.body.get("cancel_url"), null);
  assert.equal(session.body.get("billing_address_collection"), "auto");
  assert.equal(session.body.get("phone_number_collection[enabled]"), "false");
  assert.equal(session.body.get("automatic_tax[enabled]"), "false");
  assert.equal(session.body.get("payment_method_collection"), "always");
  assert.equal(session.body.get("submit_type"), "auto");
  assert.equal(session.body.get("integration_identifier"), "custom_embedded_web_0001");
  assert.equal(session.body.get("tax_id_collection[enabled]"), null);
  // Per person: one person in the organisation, Team bills at least 3. No currency chosen: the price's own.
  assert.equal(session.body.get("line_items[0][quantity]"), "3");
  assert.equal(session.body.get("currency"), null);

  calls.length = 0;
  await billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "business" }, { cfg, now: NOW });
  assert.deepEqual(calls.map((c) => c.path), ["/v1/checkout/sessions"], "the customer is reused");
  assert.equal(calls[0].body.get("line_items[0][price]"), "price_biz_m");
  assert.equal(calls[0].body.get("line_items[0][quantity]"), "20", "Business bills at least 20 people");

  calls.length = 0;
  await billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "team", currency: "ZAR" }, { cfg, now: NOW });
  assert.equal(calls[0].body.get("currency"), "zar");
  calls.length = 0;
  await billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "team", currency: "eur" }, { cfg, now: NOW });
  assert.equal(calls[0].body.get("currency"), null, "only USD, ZAR and GBP are offered");
  assert.ok(listAudit(db, { userId: owner.id }).some((e) => e.action === "billing.checkout_started"));
});

test("subscription active → the plan changes and the request is cleared; a second checkout is refused", async () => {
  org.requestPlan(db, owner.id, owner.login, "team");
  subs.set("sub_1", subscription("sub_1"));
  const r = await billing.handleStripeEvent(db, event("checkout.session.completed", { id: "cs_1", customer: "cus_1", client_reference_id: String(acme.id), subscription: "sub_1" }), { cfg, now: NOW });
  assert.equal(r.outcome, "subscription active");
  const o = org.orgOf(db, owner.id)!;
  assert.equal(o.plan, "team");
  assert.equal(o.requestedPlan, null);
  const b = billing.billingOf(db, acme.id)!;
  assert.equal(b.status, "active");
  assert.equal(b.plan, "team");
  assert.equal(b.currentPeriodEnd, "2027-01-07T10:00:00.000Z");
  assert.equal(state().readOnly, false);
  assert.ok(listAudit(db, { userId: owner.id }).some((e) => e.action === "billing.subscription_changed" && e.actor === "Stripe"));
  await assert.rejects(billing.startCheckout(db, owner.id, { login: owner.login }, { plan: "business" }, { cfg, now: NOW }), (e: Error & { status?: number }) => e.status === 409);
  const bs = await billing.billingState(db, owner.id, { cfg, now: NOW });
  assert.equal(bs.canSubscribe, false);
  assert.equal(bs.subscription?.status, "active");
  assert.deepEqual(bs.prices.find((p) => p.plan === "team" && p.interval === "month"), { plan: "team", interval: "month", amount: 29900, currency: "gbp" });
});

test("events are processed once", async () => {
  const e = subEvent("customer.subscription.updated", subscription("sub_1", { price: "price_biz_m" }));
  assert.equal((await billing.handleStripeEvent(db, e, { cfg, now: NOW })).outcome, "subscription active");
  assert.equal(org.orgOf(db, owner.id)!.plan, "business");
  assert.equal((await billing.handleStripeEvent(db, e, { cfg, now: NOW })).duplicate, true);
  // Back to Team for the rest of the tests
  await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", subscription("sub_1")), { cfg, now: NOW });
  assert.equal(org.orgOf(db, owner.id)!.plan, "team");
});

test("a failed payment warns but keeps the organisation usable; paying again clears it", async () => {
  subs.set("sub_1", subscription("sub_1", { status: "past_due" }));
  await billing.handleStripeEvent(db, event("invoice.payment_failed", { id: "in_1", customer: "cus_1", subscription: "sub_1", amount_due: 29900, currency: "gbp" }), { cfg, now: NOW });
  assert.equal(state().paymentIssue, true);
  assert.equal(state().readOnly, false);
  assert.ok(listAudit(db, { userId: owner.id }).some((e) => e.action === "billing.payment_failed" && /£299/.test(e.summary)));
  subs.set("sub_1", subscription("sub_1"));
  // Newer API versions put the subscription under parent.subscription_details
  await billing.handleStripeEvent(db, event("invoice.paid", { id: "in_2", customer: "cus_1", parent: { subscription_details: { subscription: "sub_1" } } }), { cfg, now: NOW });
  assert.equal(state().paymentIssue, false);
});

test("cancel at period end is recorded; the subscription ending makes the organisation read-only (data kept)", async () => {
  await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", subscription("sub_1", { cancel: true })), { cfg, now: NOW });
  assert.equal(billing.billingOf(db, acme.id)!.cancelAtPeriodEnd, true);
  assert.equal(state().readOnly, false);
  await billing.handleStripeEvent(db, subEvent("customer.subscription.deleted", subscription("sub_1", { status: "canceled", cancel: true })), { cfg, now: NOW });
  const s = state();
  assert.equal(s.billingLapsed, true);
  assert.equal(s.readOnly, true);
  assert.match(s.reason!, /subscription has ended/);
  assert.throws(() => org.assertCanChange(db, owner.id, NOW), /subscription has ended/);
  assert.equal(org.orgOf(db, owner.id)!.plan, "team", "the plan stays; only changes are blocked");
  const bs = await billing.billingState(db, owner.id, { cfg, now: NOW });
  assert.equal(bs.canSubscribe, true, "they can subscribe again");
});

test("subscribing again restores access; events for another subscription don't override the running one", async () => {
  subs.set("sub_2", subscription("sub_2", { price: "price_team_y" }));
  await billing.handleStripeEvent(db, event("checkout.session.completed", { id: "cs_2", customer: "cus_1", subscription: "sub_2" }), { cfg, now: NOW });
  assert.equal(state().readOnly, false);
  assert.equal(billing.billingOf(db, acme.id)!.interval, "year");
  const r = await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", subscription("sub_old", { status: "canceled" })), { cfg, now: NOW });
  assert.equal(r.outcome, "ignored: not the current subscription");
  assert.equal(state().readOnly, false);
});

test("an unknown price doesn't change the plan; unknown customers are ignored", async () => {
  await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", subscription("sub_2", { price: "price_mystery" })), { cfg, now: NOW });
  assert.equal(org.orgOf(db, owner.id)!.plan, "team");
  assert.ok(listAudit(db, { userId: owner.id }).some((e) => /doesn't recognise \(price_mystery\)/.test(e.summary)));
  const r = await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", { ...subscription("sub_9"), customer: "cus_nobody", metadata: {} }), { cfg, now: NOW });
  assert.equal(r.outcome, "ignored: unknown customer");
  assert.equal((await billing.handleStripeEvent(db, event("charge.refunded", {}), { cfg, now: NOW })).outcome, "ignored: unknown customer");
  assert.equal((await billing.handleStripeEvent(db, event("product.updated", {}), { cfg, now: NOW })).outcome, "ignored");
});

test("a plan set by Release Steward wins over a lapsed subscription", async () => {
  await billing.handleStripeEvent(db, subEvent("customer.subscription.deleted", subscription("sub_2", { status: "canceled", price: "price_team_y" })), { cfg, now: NOW });
  assert.equal(state().readOnly, true);
  org.platformUpdate(db, acme.id, "JCel-C", { plan: "enterprise" }, NOW);
  assert.equal(state().readOnly, false);
  assert.equal(billing.billingOf(db, acme.id)!.status, "manual");
});

test("customer portal opens for the organisation's Stripe customer", async () => {
  calls.length = 0;
  const r = await billing.openPortal(db, owner.id, owner.login, { cfg, now: NOW });
  assert.equal(r.url, "https://billing.stripe.com/p/session/1");
  assert.equal(calls[0].body.get("customer"), "cus_1");
  assert.equal(calls[0].body.get("return_url"), "https://releaseiq.example.test/organisation");
  const other = q.upsertUser(db, { id: 2202, login: "globex-owner", name: null, email: null, avatar_url: "" });
  org.createOrg(db, other.id, other.login, { name: "Globex" }, NOW);
  await assert.rejects(billing.openPortal(db, other.id, other.login, { cfg, now: NOW }), /Choose a plan first/);
});

test("webhook endpoint: rejects bad signatures, accepts signed events", async () => {
  const { POST } = await import("../app/api/billing/webhook/route");
  const payload = JSON.stringify(subEvent("customer.subscription.updated", subscription("sub_2", { price: "price_team_y" })));
  const send = (sig: string | null) => POST(new Request("https://releaseiq.example.test/api/billing/webhook", { method: "POST", body: payload, headers: sig ? { "stripe-signature": sig } : {} }));
  assert.equal((await send(null)).status, 400);
  assert.equal((await send(stripe.signStripePayload(payload, "whsec_wrong", Math.floor(Date.now() / 1000)))).status, 400);
  const ok = await send(stripe.signStripePayload(payload, ENV.STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)));
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { received: boolean }).received, true);
});

test("seats: the subscription follows the number of people; increases are prorated, decreases wait for the next period", async () => {
  const u = q.upsertUser(db, { id: 2301, login: "seats-owner", name: null, email: null, avatar_url: "" });
  const o = org.createOrg(db, u.id, u.login, { name: "Seats Ltd" }, NOW);
  assert.equal(billing.seatsFor(db, u.id, "team"), 3, "Team minimum");
  assert.equal((await billing.syncSeats(db, u.id, u.login, { cfg, now: NOW })).outcome, "no subscription");

  db.prepare(`INSERT INTO org_billing (org_id, customer_id, subscription_id, plan, interval, status, updated_at) VALUES (?, 'cus_seats', 'sub_seats', 'team', 'month', 'active', ?)`).run(o.id, NOW.toISOString());
  const withQuantity = (n: number) => ({ ...subscription("sub_seats", { customer: "cus_seats" }), items: { data: [{ id: "si_seats", quantity: n, price: { id: "price_team_m", recurring: { interval: "month" } } }] } });
  subs.set("sub_seats", withQuantity(3));
  assert.equal((await billing.syncSeats(db, u.id, u.login, { cfg, now: NOW })).outcome, "unchanged");

  const add = db.prepare(`INSERT INTO team_members (owner_user_id, login, roles, is_admin, added_by) VALUES (?, ?, '[]', 0, ?)`);
  for (const login of ["ana", "ben", "cy", "dee"]) add.run(u.id, login, u.login);
  calls.length = 0;
  const up = await billing.syncSeats(db, u.id, u.login, { cfg, now: NOW });
  assert.deepEqual(up, { outcome: "updated", from: 3, to: 5 });
  const post = calls.find((c) => c.method === "POST")!;
  assert.equal(post.path, "/v1/subscription_items/si_seats");
  assert.equal(post.body.get("quantity"), "5");
  assert.equal(post.body.get("proration_behavior"), "create_prorations");
  assert.ok(listAudit(db, { userId: u.id }).some((e) => e.action === "billing.seats_changed"));

  subs.set("sub_seats", withQuantity(5));
  db.prepare(`DELETE FROM team_members WHERE owner_user_id = ? AND login IN ('ana', 'ben', 'cy')`).run(u.id);
  calls.length = 0;
  assert.deepEqual(await billing.syncSeats(db, u.id, u.login, { cfg, now: NOW }), { outcome: "updated", from: 5, to: 3 }, "never below the minimum");
  assert.equal(calls.find((c) => c.method === "POST")!.body.get("proration_behavior"), "none");

  subs.delete("sub_seats");
  assert.match((await billing.syncSeats(db, u.id, u.login, { cfg, now: NOW })).outcome, /^failed/, "never throws");
});

test("checkout: a repeated click reuses the session (same idempotency key); flexible billing and the checkout label are sent", async () => {
  const u = q.upsertUser(db, { id: 2401, login: "idem-owner", name: null, email: null, avatar_url: "" });
  org.createOrg(db, u.id, u.login, { name: "Idem Ltd" }, NOW);
  const keys = async (input: { plan: string; interval?: string }, at = NOW) => {
    calls.length = 0;
    await billing.startCheckout(db, u.id, { login: u.login }, input, { cfg, now: at });
    return calls.find((c) => c.path === "/v1/checkout/sessions")!;
  };
  const first = await keys({ plan: "team" });
  const again = await keys({ plan: "team" }, new Date(NOW.getTime() + 60_000));
  assert.match(first.headers["Idempotency-Key"], /^riq-checkout-\d+-[0-9a-f]{16}-\d+$/);
  assert.equal(again.headers["Idempotency-Key"], first.headers["Idempotency-Key"], "same request a minute later: same key, so Stripe returns the same session");
  assert.notEqual((await keys({ plan: "business" })).headers["Idempotency-Key"], first.headers["Idempotency-Key"], "a different plan is a different checkout");
  assert.notEqual((await keys({ plan: "team" }, new Date(NOW.getTime() + 11 * 60_000))).headers["Idempotency-Key"], first.headers["Idempotency-Key"], "later on, a fresh session");
  assert.equal(first.body.get("subscription_data[billing_mode][type]"), "flexible");
  assert.equal(first.body.get("integration_identifier"), billing.CHECKOUT_INTEGRATION_ID);
  assert.equal(first.headers["Stripe-Version"], stripe.STRIPE_API_VERSION);
});

test("events out of order: an older 'updated' after the subscription ended doesn't bring it back", async () => {
  const u = q.upsertUser(db, { id: 2501, login: "order-owner", name: null, email: null, avatar_url: "" });
  const o = org.createOrg(db, u.id, u.login, { name: "Order Ltd" }, NOW);
  db.prepare(`INSERT INTO org_billing (org_id, customer_id, updated_at) VALUES (?, 'cus_order', ?)`).run(o.id, NOW.toISOString());
  const live = { ...subscription("sub_order", { customer: "cus_order" }), metadata: { org_id: String(o.id) } };
  await billing.handleStripeEvent(db, subEvent("customer.subscription.created", live), { cfg, now: NOW });
  assert.equal(billing.billingOf(db, o.id)!.status, "active");
  const ended = { ...live, status: "canceled" };
  await billing.handleStripeEvent(db, subEvent("customer.subscription.deleted", ended), { cfg, now: NOW });
  // The 'updated' event Stripe sent earlier arrives last, still saying "active"; Stripe itself says canceled.
  await billing.handleStripeEvent(db, event("customer.subscription.updated", live), { cfg, now: NOW });
  assert.equal(billing.billingOf(db, o.id)!.status, "canceled");
  assert.equal(org.orgState(db, u.id, NOW)!.state.readOnly, true);
});

test("an event that fails part-way is not recorded, so Stripe's retry processes it in full", async () => {
  const u = q.upsertUser(db, { id: 2601, login: "retry-owner", name: null, email: null, avatar_url: "" });
  const o = org.createOrg(db, u.id, u.login, { name: "Retry Ltd" }, NOW);
  db.prepare(`INSERT INTO org_billing (org_id, customer_id, updated_at) VALUES (?, 'cus_retry', ?)`).run(o.id, NOW.toISOString());
  const sub = { ...subscription("sub_retry", { customer: "cus_retry" }), metadata: { org_id: String(o.id) } };
  const e = event("customer.subscription.created", sub); // Stripe can't find it yet: the fetch fails
  await assert.rejects(billing.handleStripeEvent(db, e, { cfg, now: NOW }), /No such subscription/);
  assert.equal(db.prepare(`SELECT 1 FROM stripe_events WHERE id = ?`).get(e.id), undefined);
  subs.set("sub_retry", sub);
  assert.equal((await billing.handleStripeEvent(db, e, { cfg, now: NOW })).outcome, "subscription active");
  assert.equal((await billing.handleStripeEvent(db, e, { cfg, now: NOW })).duplicate, true);
});

test("a plan change in the portal brings the people billed up to the new plan's minimum", async () => {
  const u = q.upsertUser(db, { id: 2701, login: "portal-owner", name: null, email: null, avatar_url: "" });
  const o = org.createOrg(db, u.id, u.login, { name: "Portal Ltd" }, NOW);
  db.prepare(`INSERT INTO org_billing (org_id, customer_id, updated_at) VALUES (?, 'cus_portal', ?)`).run(o.id, NOW.toISOString());
  const sub = (price: string, quantity: number) => ({ ...subscription("sub_portal", { customer: "cus_portal", price }), metadata: { org_id: String(o.id) }, items: { data: [{ id: "si_portal", quantity, price: { id: price, recurring: { interval: "month" } } }] } });
  await billing.handleStripeEvent(db, subEvent("customer.subscription.created", sub("price_team_m", 3)), { cfg, now: NOW });
  calls.length = 0;
  await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", sub("price_biz_m", 3)), { cfg, now: NOW });
  assert.equal(org.orgOf(db, u.id)!.plan, "business");
  const post = calls.find((c) => c.method === "POST" && c.path === "/v1/subscription_items/si_portal");
  assert.ok(post, "the quantity was updated");
  assert.equal(post!.body.get("quantity"), "20");
  calls.length = 0;
  await billing.handleStripeEvent(db, subEvent("customer.subscription.updated", sub("price_biz_m", 20)), { cfg, now: NOW });
  assert.equal(calls.filter((c) => c.method === "POST").length, 0, "no change of plan: no seat update");
});

test("disputes, refunds and fraud warnings are recorded for the organisation", async () => {
  await billing.handleStripeEvent(db, event("charge.dispute.created", { id: "dp_1", charge: "ch_1", amount: 29900, currency: "gbp", reason: "product_not_received" }), { cfg, now: NOW });
  await billing.handleStripeEvent(db, event("charge.refunded", { id: "ch_2", customer: "cus_1", amount_refunded: 2900, currency: "usd" }), { cfg, now: NOW });
  await billing.handleStripeEvent(db, event("radar.early_fraud_warning.created", { id: "issfr_1", charge: "ch_3", fraud_type: "unauthorized_use_of_card" }), { cfg, now: NOW });
  const ev = listAudit(db, { userId: owner.id });
  assert.ok(ev.some((e) => e.action === "billing.dispute_opened" && /disputed a payment of £299.00 \(product not received\)/.test(e.summary)));
  assert.ok(ev.some((e) => e.action === "billing.refunded" && /US\$29.00|\$29.00/.test(e.summary)));
  assert.ok(ev.some((e) => e.action === "billing.fraud_warning" && /unauthorized use of card/.test(e.summary)));
});
