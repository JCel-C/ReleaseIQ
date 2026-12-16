import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A small Stripe REST client (no SDK, like the rest of Release Steward's integrations) plus webhook
 * signature verification. Encoding and verification are pure; calls take an injectable fetch.
 *
 *  STRIPE_SECRET_KEY        sk_live_… / sk_test_… (or a restricted key with the same permissions)
 *  STRIPE_PUBLISHABLE_KEY   pk_live_… / pk_test_…: Stripe.js renders the payment form on the Organisation page
 *  STRIPE_WEBHOOK_SECRET    whsec_… from the webhook endpoint
 *  STRIPE_PRICE_TEAM, STRIPE_PRICE_BUSINESS                monthly prices (price_…)
 *  STRIPE_PRICE_TEAM_YEARLY, STRIPE_PRICE_BUSINESS_YEARLY  optional yearly prices
 *
 * Tax on checkout follows the Checkout Studio set-up (automatic_tax off in lib/billing/index.ts).
 */
/** Pinned API version. Set the webhook endpoint in Stripe to the same version (docs/BILLING.md). */
export const STRIPE_API_VERSION = "2026-11-18.endive";

export type PaidPlan = "team" | "business";
export type Interval = "month" | "year";

export interface StripeConfig {
  secretKey: string | null;
  /** Public: sent to the browser for Stripe.js. */
  publishableKey: string | null;
  webhookSecret: string | null;
  prices: { plan: PaidPlan; interval: Interval; priceId: string }[];
  /** Checkout can be offered: both keys, a webhook secret and at least one price. */
  configured: boolean;
  testMode: boolean;
}

export function stripeConfig(env: Record<string, string | undefined> = process.env): StripeConfig {
  const v = (k: string) => (env[k]?.trim() ? env[k]!.trim() : null);
  const prices: StripeConfig["prices"] = [];
  for (const [plan, interval, key] of [["team", "month", "STRIPE_PRICE_TEAM"], ["business", "month", "STRIPE_PRICE_BUSINESS"], ["team", "year", "STRIPE_PRICE_TEAM_YEARLY"], ["business", "year", "STRIPE_PRICE_BUSINESS_YEARLY"]] as const) {
    const id = v(key);
    if (id) prices.push({ plan, interval, priceId: id });
  }
  const secretKey = v("STRIPE_SECRET_KEY");
  const webhookSecret = v("STRIPE_WEBHOOK_SECRET");
  const publishableKey = v("STRIPE_PUBLISHABLE_KEY");
  return { secretKey, publishableKey, webhookSecret, prices, configured: Boolean(secretKey && publishableKey && webhookSecret && prices.length), testMode: Boolean(secretKey?.includes("_test_")) };
}

export const planForPrice = (cfg: StripeConfig, priceId: string | null | undefined) => cfg.prices.find((p) => p.priceId === priceId) ?? null;
export const priceFor = (cfg: StripeConfig, plan: string, interval: string) => cfg.prices.find((p) => p.plan === plan && p.interval === interval) ?? null;

/** Stripe's form encoding: { a: { b: [ { c: 1 } ] } } → a[b][0][c]=1 */
export function formEncode(params: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (value: unknown, key: string) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${key}[${i}]`));
    else if (typeof value === "object") for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, `${key}[${k}]`);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };
  for (const [k, v] of Object.entries(params)) walk(v, k);
  return out.join("&");
}

export class StripeError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export async function stripeRequest<T>(cfg: StripeConfig, method: "GET" | "POST" | "DELETE", path: string, params: Record<string, unknown> = {}, o: { fetch?: typeof fetch; idempotencyKey?: string } = {}): Promise<T> {
  if (!cfg.secretKey) throw new StripeError("Stripe isn't set up (STRIPE_SECRET_KEY)", 503);
  const body = formEncode(params);
  const url = `https://api.stripe.com${path}${method !== "POST" && body ? `?${body}` : ""}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.secretKey}`, "Stripe-Version": STRIPE_API_VERSION };
  if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (o.idempotencyKey) headers["Idempotency-Key"] = o.idempotencyKey;
  const res = await (o.fetch ?? fetch)(url, { method, headers, body: method === "POST" ? body : undefined, signal: AbortSignal.timeout(20_000) });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } } & T;
  if (!res.ok) throw new StripeError(json.error?.message ?? `Stripe answered ${res.status}`, res.status, json.error?.code);
  return json;
}

/**
 * Verify a Stripe-Signature header ("t=…,v1=…[,v1=…]"): HMAC-SHA256 of "t.payload" with the
 * endpoint secret, within `toleranceSeconds` of now (replay protection).
 */
export function verifyStripeSignature(payload: string, header: string | null, secret: string, nowMs = Date.now(), toleranceSeconds = 300): { ok: true } | { ok: false; reason: string } {
  if (!header) return { ok: false, reason: "missing signature" };
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length) return { ok: false, reason: "malformed signature" };
  if (Math.abs(nowMs / 1000 - t) > toleranceSeconds) return { ok: false, reason: "timestamp outside tolerance" };
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"));
  const match = sigs.some((s) => {
    const got = Buffer.from(s);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  return match ? { ok: true } : { ok: false, reason: "signature mismatch" };
}

/** For tests and local tools: a valid Stripe-Signature header. */
export function signStripePayload(payload: string, secret: string, tSeconds: number): string {
  return `t=${tSeconds},v1=${createHmac("sha256", secret).update(`${tSeconds}.${payload}`).digest("hex")}`;
}
