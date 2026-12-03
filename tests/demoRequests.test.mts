// "Request a demo" on the public home page: validation (shared with the form), the public endpoint
// (honeypot, rate limit) and the platform console's follow-up. In-memory SQLite.
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const dr = await import("../lib/demoRequests");
const { POST } = await import("../app/api/demo-requests/route");

const good = { name: "Thandi", email: "Thandi@Bank.example ", company: "Example Bank", role: "CISO", teamSize: "101–500", interests: ["Audit evidence", "Not a real topic"], message: "We release weekly.", source: "hero" };
const post = (body: unknown) => POST(new Request("http://x/api/demo-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

test("validation cleans the request and explains every problem", () => {
  const v = dr.validateDemoRequest(good);
  assert.ok(v.ok);
  if (v.ok) {
    assert.equal(v.value.email, "thandi@bank.example");
    assert.deepEqual(v.value.interests, ["Audit evidence"], "unknown topics are dropped");
  }
  const bad = dr.validateDemoRequest({ name: "x", email: "nope", company: "", role: "Pope", teamSize: "9" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.deepEqual(Object.keys(bad.errors).sort(), ["company", "email", "name", "role", "teamSize"]);
  assert.equal(dr.validateDemoRequest(null).ok, false);
});

test("work email vs personal email", () => {
  assert.equal(dr.isWorkEmail("a@bank.example"), true);
  assert.equal(dr.isWorkEmail("a@gmail.com"), false);
  assert.equal(dr.isWorkEmail("a@outlook.co.za"), false);
});

test("the public endpoint stores a request; bots filling the hidden field get a quiet success", async () => {
  const r = await post(good);
  assert.equal(r.status, 201);
  const list = dr.listDemoRequests(getDb());
  assert.equal(list.length, 1);
  assert.equal(list[0].company, "Example Bank");
  assert.equal(list[0].status, "new");
  const bot = await post({ ...good, email: "bot@spam.example", website: "http://spam" });
  assert.equal(bot.status, 201);
  assert.equal(dr.listDemoRequests(getDb()).length, 1, "nothing stored for the bot");
  const invalid = await post({ name: "" });
  assert.equal(invalid.status, 400);
  assert.ok(((await invalid.json()) as { errors: Record<string, string> }).errors.email);
});

test("at most three requests per email in a day", async () => {
  const body = { ...good, email: "busy@bank.example" };
  for (let i = 0; i < 3; i++) assert.equal((await post(body)).status, 201);
  const fourth = await post(body);
  assert.equal(fourth.status, 429);
  const later = new Date(Date.now() + 25 * 3600_000);
  const v = dr.validateDemoRequest(body);
  assert.ok(v.ok && dr.saveDemoRequest(getDb(), v.value, later).id, "a day later is fine");
});

test("the platform team follows a request up; closed ones sink to the bottom", () => {
  const db = getDb();
  const [first] = dr.listDemoRequests(db).slice(-1);
  const c = dr.setDemoRequestStatus(db, first.id, "contacted", "JCel-C");
  assert.equal(c.status, "contacted");
  assert.equal(c.handledBy, "JCel-C");
  dr.setDemoRequestStatus(db, first.id, "closed", "JCel-C");
  assert.equal(dr.listDemoRequests(db).at(-1)!.id, first.id);
  const reopened = dr.setDemoRequestStatus(db, first.id, "new", "JCel-C");
  assert.equal(reopened.handledBy, null);
  assert.throws(() => dr.setDemoRequestStatus(db, 9999, "closed", "x"), /Not found/);
  assert.throws(() => dr.setDemoRequestStatus(db, first.id, "maybe" as never, "x"), /Unknown status/);
});
