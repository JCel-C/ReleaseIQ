// Contact addresses: defaults on the hosted domain, overrides for self-hosted copies, "off" hides one.
import assert from "node:assert/strict";
import { test } from "node:test";

const { contactConfig } = await import("../lib/contact");
const { BRAND } = await import("../lib/brand");

test("contact addresses default to the hosted domain", () => {
  assert.equal(BRAND.domain, "releasesteward.com");
  assert.deepEqual(contactConfig({}), { hello: "hello@releasesteward.com", support: "support@releasesteward.com", billing: "billing@releasesteward.com" });
});

test("contact addresses can be overridden or hidden; invalid values fall back", () => {
  const c = contactConfig({ CONTACT_EMAIL: " info@acme.example ", SUPPORT_EMAIL: "off", BILLING_EMAIL: "not an address" });
  assert.deepEqual(c, { hello: "info@acme.example", support: null, billing: "billing@releasesteward.com" });
  assert.equal(contactConfig({ BILLING_EMAIL: "OFF" }).billing, null);
  assert.equal(contactConfig({ SUPPORT_EMAIL: 'x@y.z"><script>' }).support, "support@releasesteward.com");
});
