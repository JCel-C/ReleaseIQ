// Demo request emails: the team notification (Reply-To the person), the thank-you to the person
// (first name only), sending through Microsoft Graph with an app-only token, and failures that
// never break the request. Microsoft is faked; no network.
import assert from "node:assert/strict";
import { test } from "node:test";

const { demoNotificationEmail, demoConfirmationEmail, firstName, sendDemoRequestEmails } = await import("../lib/demoMail");
const { platformMailConfig, platformMailStatus, resetMailToken } = await import("../lib/platformMail");
type DemoRequest = import("../lib/demoRequests").DemoRequest;

const req: DemoRequest = {
  id: 7, name: "Thandi <b>Nkosi</b>", email: "thandi@bank.example", company: "Example Bank & Co", role: "CISO", teamSize: "101–500",
  interests: ["Audit evidence", "Policies and approvals"], message: "We release weekly.\nAudit is in March.", source: "hero",
  status: "new", handledBy: null, handledAt: null, createdAt: "2026-12-11T10:00:00.000Z",
};
const cfg = { tenant: "contoso.onmicrosoft.com", clientId: "app-1", clientSecret: "s3cret", sender: "hello@releasesteward.com" };

test("mail settings: off until the three credentials are set; sender defaults to the contact address", () => {
  assert.equal(platformMailConfig({}), null);
  assert.equal(platformMailConfig({ MAIL_TENANT_ID: "t", MAIL_CLIENT_ID: "c" }), null);
  assert.deepEqual(platformMailConfig({ MAIL_TENANT_ID: "t", MAIL_CLIENT_ID: "c", MAIL_CLIENT_SECRET: "s" }), { tenant: "t", clientId: "c", clientSecret: "s", sender: "hello@releasesteward.com" });
  assert.equal(platformMailConfig({ MAIL_TENANT_ID: "t", MAIL_CLIENT_ID: "c", MAIL_CLIENT_SECRET: "s", MAIL_SENDER: "demo@acme.example" })?.sender, "demo@acme.example");
  assert.deepEqual(platformMailStatus({}), { configured: false, sender: null });
});

test("notification email: everything the person entered, escaped, with a console link", () => {
  const m = demoNotificationEmail(req, { consoleUrl: "https://releasesteward.com/platform" });
  assert.equal(m.subject, "Demo request: Example Bank & Co (Thandi <b>Nkosi</b>)");
  assert.match(m.html, /Thandi &lt;b&gt;Nkosi&lt;\/b&gt;/);
  assert.doesNotMatch(m.html, /<b>Nkosi/);
  assert.match(m.html, /Example Bank &amp; Co/);
  assert.match(m.html, /Audit evidence, Policies and approvals/);
  assert.match(m.html, /We release weekly\.<br>Audit is in March\./);
  assert.match(m.html, /href="https:\/\/releasesteward\.com\/platform"/);
  assert.doesNotMatch(m.html, /personal address/);
  assert.match(demoNotificationEmail({ ...req, email: "t@gmail.com" }, { consoleUrl: null }).html, /personal address/);
});

test("confirmation email: only the first name comes back, nothing else the person typed", () => {
  assert.equal(firstName("Thandi Nkosi"), "Thandi");
  assert.equal(firstName("  "), "there");
  assert.equal(firstName("http://spam.example/win"), "httpspamexamplewin".slice(0, 40));
  assert.equal(firstName("<script>"), "script");
  assert.equal(firstName("Zoë-Anne O'Neil"), "Zoë-Anne");
  const m = demoConfirmationEmail({ name: "Visit http://spam.example now", email: "victim@example.com" }, { replyTo: "hello@releasesteward.com", siteUrl: "https://releasesteward.com" });
  assert.equal(m.subject, "Thanks for your interest in Release Steward");
  assert.match(m.html, /Hi Visit,/);
  assert.doesNotMatch(m.html, /spam\.example/);
  assert.match(m.html, /within one business day/);
  assert.match(m.html, /href="https:\/\/releasesteward\.com\/demo"/);
  assert.match(m.html, /victim@example\.com was entered in the Request a demo form/);
});

function fakeMicrosoft(o: { failSendTo?: string } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  let tokens = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const ok = (body: unknown, status = 200) => new Response(body === null ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.startsWith("https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token")) {
      tokens++;
      const payload = Buffer.from(JSON.stringify({ tid: "tenant-guid" })).toString("base64url");
      return ok({ access_token: `h.${payload}.s`, expires_in: 3599 });
    }
    const m = url.match(/^https:\/\/graph\.microsoft\.com\/v1\.0\/users\/([^/]+)\/sendMail$/);
    if (m) {
      const body = JSON.parse(String(init?.body));
      calls.push({ url, body });
      const to = body.message.toRecipients[0].emailAddress.address;
      if (to === o.failSendTo) return ok({ error: { code: "ErrorAccessDenied", message: "Access is denied." } }, 403);
      return ok(null, 202);
    }
    return ok({ message: "Not Found" }, 404);
  }) as typeof fetch;
  return { calls, tokens: () => tokens };
}

test("sendDemoRequestEmails sends both emails as the sender mailbox, reusing one token", async () => {
  resetMailToken();
  const ms = fakeMicrosoft();
  const r = await sendDemoRequestEmails(req, { appUrl: "https://releasesteward.com/", cfg, env: {}, now: 1_000 });
  assert.deepEqual(r, { notified: true, confirmed: true, errors: [] });
  assert.equal(ms.tokens(), 1, "one token for both emails");
  assert.equal(ms.calls.length, 2);
  for (const c of ms.calls) assert.match(c.url, /\/users\/hello%40releasesteward\.com\/sendMail$/);
  const [team, person] = ms.calls.map((c) => (c.body as { message: { toRecipients: { emailAddress: { address: string } }[]; replyTo?: { emailAddress: { address: string } }[]; subject: string } }).message);
  assert.equal(team.toRecipients[0].emailAddress.address, "hello@releasesteward.com");
  assert.equal(team.replyTo?.[0].emailAddress.address, "thandi@bank.example", "Reply answers the person");
  assert.match(team.subject, /^Demo request: Example Bank/);
  assert.equal(person.toRecipients[0].emailAddress.address, "thandi@bank.example");
  assert.equal(person.replyTo?.[0].emailAddress.address, "hello@releasesteward.com");

  // a second request within the token's life doesn't fetch another token
  await sendDemoRequestEmails(req, { appUrl: null, cfg, env: {}, now: 2_000 });
  assert.equal(ms.tokens(), 1);
});

test("sendDemoRequestEmails never throws: off without settings, and each failure is reported", async () => {
  resetMailToken();
  const ms = fakeMicrosoft({ failSendTo: "thandi@bank.example" });
  assert.deepEqual(await sendDemoRequestEmails(req, { appUrl: null, cfg: null, env: {} }), { notified: false, confirmed: false, errors: [] });
  assert.equal(ms.calls.length, 0);
  const r = await sendDemoRequestEmails(req, { appUrl: null, cfg, env: {}, now: 5_000 });
  assert.equal(r.notified, true);
  assert.equal(r.confirmed, false);
  assert.match(r.errors[0], /^confirmation: Microsoft Graph refused to send email as hello@releasesteward\.com/);
});
