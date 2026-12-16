// Hardening: rate limits on public endpoints, the per-account MFA lockout (across login attempts),
// and the security headers. In-memory SQLite, no network. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const rl = await import("../lib/server/rateLimit");
const { securityHeaders, contentSecurityPolicy } = await import("../lib/server/securityHeaders");
const totp = await import("../lib/auth/totp");
const auth = await import("../lib/auth/sessions");
const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { listAudit } = await import("../lib/governance/audit");

// ------------------------------------------------------------------ rate limits
test("sliding window: the limit holds within the window and frees up as old hits age out", () => {
  const store = new Map<string, number[]>();
  const l = { limit: 3, windowMs: 60_000 };
  const t = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(rl.hit(store, "k", l, t + i * 1000).ok, true);
  const blocked = rl.hit(store, "k", l, t + 5000);
  assert.deepEqual([blocked.ok, blocked.retryAfterSeconds], [false, 55], "first hit at t frees up at t+60s");
  assert.equal(rl.hit(store, "other", l, t + 5000).ok, true, "keys are independent");
  assert.equal(rl.hit(store, "k", l, t + 60_001).ok, true, "oldest hit aged out");
  assert.equal(rl.hit(store, "k", l, t + 60_002).ok, false);
});

test("the caller's IP comes from Cloudflare first, then the proxy chain", () => {
  const req = (h: Record<string, string>) => new Request("http://x/", { headers: h });
  assert.equal(rl.clientIp(req({ "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "10.0.0.1" })), "203.0.113.9");
  assert.equal(rl.clientIp(req({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" })), "198.51.100.7");
  assert.equal(rl.clientIp(req({})), "unknown");
});

test("rateLimited answers 429 with Retry-After (JSON) or redirects back with a message (browser)", async () => {
  rl.resetRateLimits();
  const req = () => new Request("http://x/api/demo-requests", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.50" } });
  const t = 5_000_000;
  for (let i = 0; i < rl.LIMITS.demo.limit; i++) assert.equal(rl.rateLimited(req(), "demo", { now: t }), null);
  const res = rl.rateLimited(req(), "demo", { now: t })!;
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "3600");
  assert.match(((await res.json()) as { error: string }).error, /Too many attempts\. Please wait 60 minutes/);
  assert.equal(rl.rateLimited(new Request("http://x/", { headers: { "cf-connecting-ip": "203.0.113.51" } }), "demo", { now: t }), null, "other people aren't affected");

  rl.resetRateLimits();
  const signin = () => new Request("http://x/api/auth/github/login", { headers: { "cf-connecting-ip": "203.0.113.60" } });
  for (let i = 0; i < rl.LIMITS.signin.limit; i++) rl.rateLimited(signin(), "signin", { now: t, redirectTo: "https://app.example.com/signin" });
  const r = rl.rateLimited(signin(), "signin", { now: t, redirectTo: "https://app.example.com/signin" })!;
  assert.ok(r.status >= 300 && r.status < 400);
  const loc = new URL(r.headers.get("location")!);
  assert.equal(loc.pathname, "/signin");
  assert.match(loc.searchParams.get("error")!, /Too many attempts/);
});

test("every public entry point is rate limited", async () => {
  const fs = await import("node:fs");
  const routes: [string, string][] = [
    ["app/api/auth/github/login/route.ts", "signin"],
    ["app/api/auth/microsoft/start/route.ts", "signin"],
    ["app/api/auth/mfa/verify/route.ts", "mfa"],
    ["app/api/auth/mfa/confirm/route.ts", "mfa"],
    ["app/api/auth/mfa/setup/route.ts", "mfa"],
    ["app/api/demo-requests/route.ts", "demo"],
    ["app/api/org/route.ts", "signup"],
  ];
  for (const [file, bucket] of routes) assert.match(fs.readFileSync(file, "utf8"), new RegExp(`rateLimited\\(req, "${bucket}"`), file);
});

// ------------------------------------------------------------------ account lockout
const db = getDb();
const bob = q.upsertUser(db, { id: 4101, login: "bob", name: "Bob", email: "bob@example.com", avatar_url: "" });
const T0 = Date.parse("2026-12-07T08:00:00Z");

test("10 wrong codes across login attempts pause the account for 15 minutes, even with the right code", async () => {
  const { decrypt } = await import("../lib/server/crypto");
  const s1 = auth.createLoginSession(db, bob.id, { method: "github" }, T0);
  const e = auth.beginEnrolment(db, s1, T0);
  auth.confirmEnrolment(db, s1, totp.codeAt(e.secret, totp.stepAt(T0)), T0);
  const code = (at: number) => totp.codeAt(decrypt((db.prepare("SELECT secret_enc FROM user_mfa WHERE user_id = ?").get(bob.id) as { secret_enc: string }).secret_enc), totp.stepAt(at));

  const t = T0 + 60_000;
  // Two login attempts of five wrong codes each (each attempt ends after five)
  for (let a = 0; a < 2; a++) {
    const id = auth.createLoginSession(db, bob.id, { method: "github" }, t);
    for (let i = 0; i < 5; i++) assert.throws(() => auth.verifyMfa(db, id, { code: "000000" }, t + i));
  }
  assert.equal(listAudit(db, { userId: bob.id, action: "auth.account_locked" }).length, 1);

  const id3 = auth.createLoginSession(db, bob.id, { method: "github" }, t + 1000);
  assert.throws(() => auth.verifyMfa(db, id3, { code: code(t + 1000) }, t + 1000), (err: Error & { status?: number }) => /Too many wrong codes for this account\. Please wait 15 minutes/.test(err.message) && err.status === 429);
  assert.throws(() => auth.verifyMfa(db, id3, { recoveryCode: "aaaaa-bbbbb" }, t + 1000), /for this account/, "recovery codes are paused too");

  const later = t + 16 * 60_000;
  const id4 = auth.createLoginSession(db, bob.id, { method: "github" }, later);
  assert.deepEqual(auth.verifyMfa(db, id4, { code: code(later) }, later), { next: null }, "works again after the pause");
});

test("an admin's MFA reset lifts a lockout", () => {
  const t = T0 + 3 * 3600_000;
  for (let a = 0; a < 2; a++) {
    const id = auth.createLoginSession(db, bob.id, { method: "github" }, t);
    for (let i = 0; i < 5; i++) assert.throws(() => auth.verifyMfa(db, id, { code: "000000" }, t + i));
  }
  auth.resetMfa(db, bob.id, "owner", bob.id);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM auth_failures WHERE user_id = ?").get(bob.id) as { n: number }).n, 0);
});

// ------------------------------------------------------------------ headers
test("security headers: strict CSP (only GitHub avatars from elsewhere), HSTS, no framing", () => {
  const h = Object.fromEntries(securityHeaders(false).map((x) => [x.key, x.value]));
  for (const k of ["Content-Security-Policy", "Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"]) assert.ok(h[k], k);
  const csp = h["Content-Security-Policy"];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /img-src 'self' data: blob: https:\/\/avatars\.githubusercontent\.com/);
  assert.doesNotMatch(csp, /unsafe-eval/, "production build doesn't allow eval");
  assert.match(contentSecurityPolicy(true), /unsafe-eval/, "dev server needs it for hot reload");
  assert.equal(h["X-Frame-Options"], "DENY");
  assert.match(h["Strict-Transport-Security"], /max-age=31536000/);
  // Stripe.js (the payment form) and nothing else from outside: no wildcard sources.
  assert.match(csp, /script-src [^;]*https:\/\/js\.stripe\.com/);
  assert.match(csp, /frame-src https:\/\/js\.stripe\.com https:\/\/\*\.js\.stripe\.com https:\/\/hooks\.stripe\.com(;|$)/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.stripe\.com(;|$)/);
  assert.doesNotMatch(csp, /(^|[\s;])(\*|https:)(;|\s|$)/, "no catch-all sources");
  assert.match(h["Permissions-Policy"], /payment=\(self "https:\/\/js\.stripe\.com"\)/);
});
