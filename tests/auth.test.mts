// Login: authenticator codes (RFC 6238), session rules (MFA pending → active, 30 min idle, 12 h
// max, browser-session cookies), setting up the authenticator app, recovery codes, lock-out and
// resets. In-memory SQLite. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const totp = await import("../lib/auth/totp");
const auth = await import("../lib/auth/sessions");
const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { listAudit } = await import("../lib/governance/audit");

// ------------------------------------------------------------------ TOTP
test("authenticator codes match RFC 6238's published examples", () => {
  const secret = totp.base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(totp.base32Decode(secret).toString(), "12345678901234567890");
  // RFC 6238 appendix B (SHA-1), last 6 of the 8-digit values
  assert.equal(totp.codeAt(secret, totp.stepAt(59_000)), "287082");
  assert.equal(totp.codeAt(secret, totp.stepAt(1111111109_000)), "081804");
  assert.equal(totp.codeAt(secret, totp.stepAt(1234567890_000)), "005924");
  assert.equal(totp.codeAt(secret, totp.stepAt(2000000000_000)), "279037");
});

test("a code is accepted for 30 seconds either side, never twice, and never in the wrong shape", () => {
  const s = totp.newSecret();
  const t = 1_800_000_000_000;
  const step = totp.stepAt(t);
  assert.equal(totp.verifyCode(s, totp.codeAt(s, step), t), step);
  assert.equal(totp.verifyCode(s, totp.codeAt(s, step - 1), t), step - 1, "phone clock 30 s slow");
  assert.equal(totp.verifyCode(s, totp.codeAt(s, step + 1), t), step + 1, "phone clock 30 s fast");
  assert.equal(totp.verifyCode(s, totp.codeAt(s, step - 2), t), null);
  assert.equal(totp.verifyCode(s, totp.codeAt(s, step), t, step), null, "already used");
  assert.equal(totp.verifyCode(s, "12345", t), null);
  assert.equal(totp.verifyCode(s, "abcdef", t), null);
  assert.match(totp.otpauthUri(s, "thandi@contoso.com"), new RegExp(`^otpauth://totp/Release%20Steward:thandi%40contoso\\.com\\?secret=${s}&issuer=Release%20Steward&algorithm=SHA1&digits=6&period=30$`));
});

// ------------------------------------------------------------------ sessions
const db = getDb();
const alice = q.upsertUser(db, { id: 3101, login: "alice", name: "Alice", email: "alice@example.com", avatar_url: "" });
const T0 = Date.parse("2026-12-02T08:00:00Z");
const { decrypt } = await import("../lib/server/crypto");
const codeFor = (userId: number, at: number) => {
  const row = db.prepare("SELECT secret_enc FROM user_mfa WHERE user_id = ?").get(userId) as { secret_enc: string };
  return totp.codeAt(decrypt(row.secret_enc), totp.stepAt(at));
};

test("a GitHub login stays pending until MFA; pending sessions can't be used", () => {
  const id = auth.createLoginSession(db, alice.id, { method: "github", next: "/dashboard" }, T0);
  const s = auth.sessionStatus(db, id, T0 + 1000);
  assert.equal(s.status, "pending");
  assert.equal(s.status === "pending" && s.enrolled, false);
  assert.equal(s.status === "pending" && s.next, "/dashboard");
  assert.equal(auth.sessionStatus(db, undefined).status, "none");
  assert.equal(auth.sessionStatus(db, "nope").status, "expired");
});

test("first login: set up the authenticator app, then get 10 one-time recovery codes", () => {
  const id = auth.createLoginSession(db, alice.id, { method: "github", next: "/onboarding" }, T0);
  const e = auth.beginEnrolment(db, id, T0);
  assert.match(e.uri, /^otpauth:\/\/totp\/Release%20Steward:alice%40example\.com\?secret=[A-Z2-7]{32}/);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM user_mfa").all()), new RegExp(e.secret), "secret encrypted at rest");
  assert.throws(() => auth.confirmEnrolment(db, id, "000000", T0), /isn't right\. 4 attempts left/);
  const r = auth.confirmEnrolment(db, id, totp.codeAt(e.secret, totp.stepAt(T0)), T0);
  assert.equal(r.recoveryCodes.length, 10);
  assert.ok(r.recoveryCodes.every((c) => /^[0-9a-f]{5}-[0-9a-f]{5}$/.test(c)));
  assert.equal(new Set(r.recoveryCodes).size, 10);
  assert.equal(r.next, "/onboarding");
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM mfa_recovery_codes").all()), new RegExp(r.recoveryCodes[0]), "only hashes stored");
  const s = auth.sessionStatus(db, id, T0 + 1000);
  assert.deepEqual([s.status, s.status === "active" && s.mfa], ["active", "totp"]);
  assert.equal(auth.mfaEnrolled(db, alice.id), true);
  assert.throws(() => auth.beginEnrolment(db, auth.createLoginSession(db, alice.id, { method: "github" }, T0), T0), /already set up/, "can't replace a working app without a reset");
  assert.ok(listAudit(db, { userId: alice.id, action: "auth.mfa_enrolled" }).length === 1);
  (globalThis as { recovery?: string[] }).recovery = r.recoveryCodes;
});

test("returning login: the authenticator code, which can't be reused", () => {
  const t = T0 + 3600_000;
  const id = auth.createLoginSession(db, alice.id, { method: "github", next: "/dashboard" }, t);
  const s = auth.sessionStatus(db, id, t);
  assert.equal(s.status === "pending" && s.enrolled, true);
  const code = codeFor(alice.id, t);
  assert.deepEqual(auth.verifyMfa(db, id, { code }, t), { next: "/dashboard" });
  assert.equal(auth.sessionStatus(db, id, t).status, "active");
  const id2 = auth.createLoginSession(db, alice.id, { method: "github" }, t);
  assert.throws(() => auth.verifyMfa(db, id2, { code }, t + 5000), /isn't right/, "same code, same 30 seconds: refused");
  assert.match(listAudit(db, { userId: alice.id, action: "auth.signin" })[0].summary, /alice logged in with GitHub and an authenticator code/);
});

test("a recovery code works once", () => {
  const codes = (globalThis as { recovery?: string[] }).recovery!;
  const id = auth.createLoginSession(db, alice.id, { method: "github" }, T0);
  assert.deepEqual(auth.verifyMfa(db, id, { recoveryCode: codes[0].toUpperCase() }, T0), { next: null, recoveryCodesLeft: 9 });
  const id2 = auth.createLoginSession(db, alice.id, { method: "github" }, T0);
  assert.throws(() => auth.verifyMfa(db, id2, { recoveryCode: codes[0] }, T0), /isn't right/);
  assert.match(listAudit(db, { userId: alice.id, action: "auth.signin" })[0].summary, /recovery code \(9 left\)/);
});

test("five wrong codes end the login attempt", () => {
  const id = auth.createLoginSession(db, alice.id, { method: "github" }, T0);
  for (let i = 0; i < 4; i++) assert.throws(() => auth.verifyMfa(db, id, { code: "000000" }, T0), /isn't right/);
  assert.throws(() => auth.verifyMfa(db, id, { code: "000000" }, T0), /Too many wrong codes/);
  assert.equal(auth.sessionStatus(db, id, T0).status, "expired");
  assert.ok(listAudit(db, { userId: alice.id, action: "auth.mfa_locked" }).length === 1);
});

test("Microsoft sign-ins that already did MFA are logged in straight away", () => {
  const id = auth.createLoginSession(db, alice.id, { method: "microsoft", providerMfa: true }, T0);
  const s = auth.sessionStatus(db, id, T0);
  assert.deepEqual([s.status, s.status === "active" && s.mfa], ["active", "provider"]);
  const id2 = auth.createLoginSession(db, alice.id, { method: "microsoft", providerMfa: false }, T0);
  assert.equal(auth.sessionStatus(db, id2, T0).status, "pending", "no MFA from Microsoft: authenticator code needed");
});

test("sessions end after 30 minutes idle and 12 hours at most; background polling isn't activity", () => {
  const id = auth.createLoginSession(db, alice.id, { method: "microsoft", providerMfa: true }, T0);
  assert.equal(auth.sessionStatus(db, id, T0 + 25 * 60_000).status, "active", "polling without touch");
  assert.deepEqual(auth.sessionStatus(db, id, T0 + 31 * 60_000), { status: "expired", reason: "idle" });
  const id2 = auth.createLoginSession(db, alice.id, { method: "microsoft", providerMfa: true }, T0);
  for (let m = 20; m < 12 * 60; m += 20) assert.equal(auth.sessionStatus(db, id2, T0 + m * 60_000, { touch: true }).status, "active", `active at ${m} min`);
  assert.deepEqual(auth.sessionStatus(db, id2, T0 + 12 * 3600_000 + 1000, { touch: true }), { status: "expired", reason: "max" });
  // sessions from before this change have no login state: log in again
  q.createSession(db, "legacy", alice.id, new Date(T0 + 86400_000));
  assert.deepEqual(auth.sessionStatus(db, "legacy", T0), { status: "expired", reason: "unknown" });
  assert.equal(q.getSessionUser(db, "legacy"), undefined, "and it's gone");
});

test("an admin reset removes the authenticator app, recovery codes and sessions", () => {
  const id = auth.createLoginSession(db, alice.id, { method: "microsoft", providerMfa: true }, T0);
  auth.resetMfa(db, alice.id, "owner", alice.id);
  assert.equal(auth.mfaEnrolled(db, alice.id), false);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ?").get(alice.id) as { n: number }).n, 0);
  assert.equal(auth.sessionStatus(db, id, T0).status, "expired");
  assert.match(listAudit(db, { userId: alice.id, action: "auth.mfa_reset" })[0].summary, /owner reset multi-factor authentication for alice/);
});

test("GitHub login always shows GitHub's account picker, so people can switch accounts", async () => {
  process.env.GITHUB_CLIENT_ID = "test-client";
  process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
  process.env.PUBLIC_URL = "http://localhost:3000";
  const { GET } = await import("../app/api/auth/github/login/route");
  const res = await GET(new Request("http://localhost:3000/api/auth/github/login", { headers: { "x-forwarded-for": "203.0.113.77" } }));
  const loc = new URL(res.headers.get("location")!);
  assert.equal(loc.origin + loc.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(loc.searchParams.get("prompt"), "select_account");
  assert.ok(loc.searchParams.get("state"));
});
