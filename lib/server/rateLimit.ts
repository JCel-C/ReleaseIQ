import { NextResponse } from "next/server";

/**
 * Small in-process rate limiter (sliding window) for public endpoints: sign-in starts, MFA,
 * demo requests, sign-up. Release Steward runs as one process, so memory is the right place; if it
 * ever runs on several servers this moves to the shared store.
 *
 * `hit` is pure apart from the Map it is given, and takes the time in, so it is easy to test.
 */
export type Limit = { limit: number; windowMs: number };
export type Hit = { ok: boolean; remaining: number; retryAfterSeconds: number };

export const LIMITS = {
  signin: { limit: 20, windowMs: 10 * 60_000 }, // starting a GitHub / Microsoft login
  mfa: { limit: 30, windowMs: 10 * 60_000 }, // codes per IP (accounts also have their own lockout)
  demo: { limit: 10, windowMs: 60 * 60_000 }, // "Request a demo"
  signup: { limit: 10, windowMs: 60 * 60_000 }, // creating an organisation
  clientError: { limit: 30, windowMs: 10 * 60_000 }, // error reports from browsers
  stripe: { limit: 600, windowMs: 10 * 60_000 }, // Stripe webhooks (signed; a cap against floods only)
  testUpload: { limit: 300, windowMs: 10 * 60_000 }, // test results and coverage from CI (token-authenticated)
} satisfies Record<string, Limit>;

const MAX_KEYS = 50_000;

export function hit(store: Map<string, number[]>, key: string, l: Limit, now: number): Hit {
  const since = now - l.windowMs;
  const times = (store.get(key) ?? []).filter((t) => t > since);
  if (times.length >= l.limit) {
    store.set(key, times);
    return { ok: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((times[0] + l.windowMs - now) / 1000)) };
  }
  times.push(now);
  store.set(key, times);
  if (store.size > MAX_KEYS) prune(store, now, l.windowMs);
  return { ok: true, remaining: l.limit - times.length, retryAfterSeconds: 0 };
}

function prune(store: Map<string, number[]>, now: number, windowMs: number) {
  for (const [k, times] of store) if (!times.length || times[times.length - 1] <= now - windowMs) store.delete(k);
  // Still too big (a flood of distinct keys): drop the oldest entries.
  for (const k of store.keys()) {
    if (store.size <= MAX_KEYS) break;
    store.delete(k);
  }
}

/** The caller's IP: Cloudflare's header first (the tunnel), then the proxy chain, then nothing. */
export function clientIp(req: Request): string {
  const h = req.headers;
  const cf = h.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return h.get("x-real-ip")?.trim() || "unknown";
}

const g = globalThis as unknown as { __releaseiqRate?: Map<string, number[]> };
const store = () => (g.__releaseiqRate ??= new Map());

/** Reset every counter (tests). */
export function resetRateLimits() {
  store().clear();
}

/**
 * Count this request against `bucket` for the caller's IP. Returns a 429 response when over the
 * limit (JSON, or a redirect to `redirectTo` for browser navigations), otherwise null.
 */
export function rateLimited(req: Request, bucket: keyof typeof LIMITS, o: { redirectTo?: string; now?: number } = {}): Response | null {
  const r = hit(store(), `${bucket}:${clientIp(req)}`, LIMITS[bucket], o.now ?? Date.now());
  if (r.ok) return null;
  const minutes = Math.ceil(r.retryAfterSeconds / 60);
  const message = `Too many attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;
  console.warn(`[releaseiq] rate limit: ${bucket} for ${clientIp(req)}`);
  if (o.redirectTo) {
    const url = new URL(o.redirectTo);
    url.searchParams.set("error", message);
    return NextResponse.redirect(url, { headers: { "Retry-After": String(r.retryAfterSeconds) } });
  }
  return NextResponse.json({ error: message, retryAfterSeconds: r.retryAfterSeconds }, { status: 429, headers: { "Retry-After": String(r.retryAfterSeconds), "Cache-Control": "no-store" } });
}
