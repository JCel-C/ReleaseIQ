import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
const { BRAND } = await import("../lib/brand");
const totp = await import("../lib/auth/totp");

test("the product is Release Steward and its bot is Steward (the PR comment heading is checked in pr.test)", () => {
  assert.equal(BRAND.name, "Release Steward");
  assert.equal(BRAND.bot, "Steward");
  assert.equal(BRAND.wordmark.join(""), "ReleaseSteward");
  assert.equal(BRAND.configFile, ".releasesteward.yml");
  assert.match(totp.otpauthUri("JBSWY3DPEHPK3PXP", "a@b.co"), /issuer=Release%20Steward&/);
});

/** Every source file people's screens, emails and documents are built from. */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(tsx?|mts|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

test("the old name is gone from everything people see (identifiers that must not change are allowed)", () => {
  const allowed = /X-ReleaseIQ-|JCel-C\/ReleaseIQ|ReleaseIQ@\d/g; // email header names other systems may filter on; the GitHub repository
  const left = ["app", "components", "lib"].flatMap((d) => sources(d)).filter((f) => /ReleaseIQ|Release IQ/.test(readFileSync(f, "utf8").replace(allowed, "")));
  assert.deepEqual(left, []);
});
