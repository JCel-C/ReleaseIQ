// Legal pages: documents filled from configuration, no gaps or broken links, acceptance per
// version (audited), security.txt, and acceptance required to create an organisation.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const legal = await import("../lib/legal");
const content = await import("../components/legal/content");
const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { listAudit } = await import("../lib/governance/audit");

const flatten = (d: { sections: { heading: string; body: (string | string[])[] }[] }) => d.sections.flatMap((s) => [s.heading, ...s.body.flat()]).join("\n");

test("configuration: sensible defaults, and the details still missing are listed", () => {
  const c = legal.legalConfig({});
  assert.deepEqual([c.company, c.email, c.securityEmail, c.governingLaw], ["Release Steward", null, null, null]);
  assert.equal(legal.missingLegalDetails(c).length, 4);
  const full = legal.legalConfig({ LEGAL_COMPANY_NAME: "Nodes & Notions (Pty) Ltd", LEGAL_COMPANY_DETAILS: "Reg. 2026/000001/07, Cape Town", LEGAL_CONTACT_EMAIL: "privacy@example.com", LEGAL_GOVERNING_LAW: "South Africa", LEGAL_SECURITY_EMAIL: "security@example.com" });
  assert.deepEqual(legal.missingLegalDetails(full), []);
  assert.equal(full.securityEmail, "security@example.com");
  assert.equal(legal.legalConfig({ LEGAL_CONTACT_EMAIL: "a@b.co" }).securityEmail, "a@b.co", "security contact falls back to the legal contact");
});

test("all five documents exist and read cleanly with or without company details", () => {
  for (const env of [{}, { LEGAL_COMPANY_NAME: "Acme Ltd", LEGAL_COMPANY_DETAILS: "Reg 1, London", LEGAL_CONTACT_EMAIL: "legal@acme.test", LEGAL_GOVERNING_LAW: "England and Wales" }]) {
    const docs = content.legalDocuments(legal.legalConfig(env));
    assert.deepEqual(docs.map((d) => d.slug), ["terms", "privacy", "dpa", "subprocessors", "security"]);
    for (const d of docs) {
      const text = flatten(d);
      assert.doesNotMatch(text, /undefined|null|\[object|\$\{/, `${d.slug} has a gap`);
      assert.ok(new Set(d.sections.map((s) => s.id)).size === d.sections.length, `${d.slug} section ids unique`);
    }
  }
  const filled = flatten(content.legalDocument(legal.legalConfig({ LEGAL_COMPANY_NAME: "Acme Ltd", LEGAL_COMPANY_DETAILS: "Reg 1, London", LEGAL_CONTACT_EMAIL: "legal@acme.test", LEGAL_GOVERNING_LAW: "England and Wales" }), "terms")!);
  assert.match(filled, /Acme Ltd \(Reg 1, London\)/);
  assert.match(filled, /governed by the laws of England and Wales/);
  assert.match(filled, /\[legal@acme\.test\]\(mailto:legal@acme\.test\)/);
  const bare = flatten(content.legalDocument(legal.legalConfig({}), "privacy")!);
  assert.match(bare, /Request a demo/, "no email configured: points to the form instead");
});

test("links inside the documents go to pages that exist", () => {
  const known = new Set(["/legal/terms", "/legal/privacy", "/legal/dpa", "/legal/subprocessors", "/legal/security", "/.well-known/security.txt"]);
  for (const d of content.legalDocuments(legal.legalConfig({ LEGAL_SECURITY_EMAIL: "s@x.test" }))) {
    for (const m of flatten(d).matchAll(/\]\((\/[^)#]*)/g)) assert.ok(known.has(m[1]), `${d.slug} links to ${m[1]}`);
  }
});

test("the privacy policy lists exactly the cookies the app sets", () => {
  const doc = content.legalDocument(legal.legalConfig({}), "privacy")!;
  const text = doc.sections.find((x) => x.id === "cookies")!.body.flat().join("\n");
  const session = fs.readFileSync("lib/server/session.ts", "utf8") + fs.readFileSync("lib/live/repoScope.ts", "utf8");
  const set = [...session.matchAll(/_COOKIE = "([a-z_]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(set, ["riq_ms_state", "riq_oauth_state", "riq_repos", "riq_session"]);
  for (const c of set) assert.match(text, new RegExp(`\\b${c}\\b`), c);
});

test("sub-processors include hosting from configuration", () => {
  const list = content.subProcessors(legal.legalConfig({ LEGAL_HOSTING: "Microsoft Azure, South Africa North" }));
  assert.ok(list.some((p) => p.name.startsWith("Cloudflare")));
  assert.ok(list.some((p) => p.name.startsWith("Stripe")));
  assert.equal(list.find((p) => p.name === "Hosting")?.location, "Microsoft Azure, South Africa North");
});

test("acceptance is per version, idempotent and audited", () => {
  const db = getDb();
  const owner = q.upsertUser(db, { id: 6101, login: "dana", name: "Dana", email: "dana@example.com", avatar_url: "" });
  assert.equal(legal.hasAccepted(db, owner.id), false);
  legal.acceptLegal(db, owner.id, "dana", { ip: "203.0.113.5", now: new Date("2026-12-07T10:00:00Z") });
  legal.acceptLegal(db, owner.id, "dana", { ip: "203.0.113.5" });
  assert.equal(legal.hasAccepted(db, owner.id), true);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM legal_acceptances WHERE user_id = ?").get(owner.id) as { n: number }).n, 1);
  assert.deepEqual(legal.lastAcceptance(db, owner.id), { version: legal.LEGAL_VERSION, actor: "dana", acceptedAt: "2026-12-07T10:00:00.000Z" });
  assert.equal(legal.hasAccepted(db, owner.id, "2027-06-01"), false, "a new version needs accepting again");
  assert.match(listAudit(db, { userId: owner.id, action: "legal.accepted" })[0].summary, /dana accepted the Terms of Service, Privacy Policy and Data Processing Agreement/);
});

test("security.txt follows RFC 9116", async () => {
  process.env.LEGAL_SECURITY_EMAIL = "security@example.com";
  const { GET } = await import("../app/.well-known/security.txt/route");
  const body = await (await GET()).text();
  assert.match(body, /^Contact: mailto:security@example\.com$/m);
  assert.match(body, /^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/m);
  assert.match(body, /^Policy: .*\/legal\/security#disclosure$/m);
  delete process.env.LEGAL_SECURITY_EMAIL;
});

test("creating an organisation requires accepting the terms; the footer links every document", () => {
  const route = fs.readFileSync("app/api/org/route.ts", "utf8");
  assert.match(route, /body\.acceptTerms !== true\) return error\(/);
  assert.match(route, /acceptLegal\(db, user\.id, user\.login/);
  assert.match(fs.readFileSync("components/org/OnboardingForm.tsx", "utf8"), /acceptTerms: agree/);
  const footer = fs.readFileSync("app/(public)/layout.tsx", "utf8");
  for (const s of ["terms", "privacy", "dpa", "subprocessors", "security"]) assert.match(footer, new RegExp(`href="/legal/${s}"`));
  assert.match(fs.readFileSync("lib/server/http.ts", "utf8"), /\\\/api\\\/legal\\\//, "accepting works while read-only");
});
