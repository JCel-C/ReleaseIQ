// Supply-chain and secret hygiene: the secret scanner's rules, and checks on the repository
// itself (no secrets tracked, every GitHub Action pinned to a commit, least-privilege workflow
// permissions, Dependabot configured, .env.local ignored). No network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";
import { redact, scanText } from "../lib/security/secrets.mjs";

// Fake credentials are assembled at run time so this file doesn't trip the scanner itself.
const x = (n: number, c = "a") => c.repeat(n);
const FAKES: [string, string][] = [
  ["github-token", `token = "${"gh" + "p_"}${x(36, "A1")}"`],
  ["github-token", `${"github" + "_pat_"}${x(70, "b")}`],
  ["stripe-live-key", `const k = "${"sk" + "_live_"}${x(24, "Z")}";`],
  ["stripe-webhook-secret", `${"whs" + "ec_"}${x(40, "q")}`],
  ["aws-access-key", `${"AK" + "IA"}${x(16, "Q")}`],
  ["private-key", `-----BEGIN ${"RSA PRIVATE"} KEY-----`],
  ["slack-webhook", `https://hooks.slack.com/services/${"T0123ABCD"}/B0123ABCD/${x(24, "k")}`],
  ["discord-webhook", `https://discord.com/api/webhooks/123456/${x(64, "d")}`],
  ["cloudflare-tunnel-token", `${"eyJhIjoi"}${x(80, "M")}`],
  ["env-secret", `${"SESSION" + "_SECRET"}=${x(40, "s")}`],
  ["releaseiq-upload-token", `RELEASEIQ_UPLOAD_TOKEN: ${"riq" + "_up_"}${x(43, "u")}`],
  ["anthropic-api-key", `const key = "${"sk-" + "ant-api03-"}${x(90, "K")}";`],
  ["env-secret", `${"ANTHROPIC" + "_API_KEY"}=${x(40, "z")}`],
];

test("the scanner finds every kind of credential Release Steward handles", () => {
  for (const [rule, line] of FAKES) {
    const f = scanText("src/example.ts", `const a = 1;\n${line}\n`);
    assert.equal(f.length, 1, `${rule}: ${line.slice(0, 30)}`);
    assert.deepEqual([f[0].rule, f[0].line], [rule, 2]);
    assert.ok(!f[0].excerpt.includes(line.slice(10, 40)), "the report never prints the whole value");
  }
});

test("documented fakes, test values and allow-listed lines pass", () => {
  assert.deepEqual(scanText("tests/a.ts", `const id = "${"AKIA"}IOSFODNN7EXAMPLE";`), [], "AWS's published example key");
  assert.deepEqual(scanText("tests/a.ts", `STRIPE_WEBHOOK_SECRET: "whsec_fake_secret",`), [], "short test values");
  assert.deepEqual(scanText("tests/a.ts", `const t = "${"gh" + "p_"}${x(36)}"; // riq-allow-secret`), []);
  assert.deepEqual(scanText(".env.example", `# ${"SESSION" + "_SECRET"}=`), [], "empty example settings");
});

test("files that hold secrets are refused whatever they contain", () => {
  for (const f of [".env.local", ".env", "deploy/.env.production", "certs/server.key", "tunnel.pem"]) assert.equal(scanText(f, "")[0]?.rule, "forbidden-file", f);
  assert.deepEqual(scanText(".env.example", "PUBLIC_URL="), []);
  assert.match(redact("abcdefghijklmnopqrstuvwxyz"), /^abcdefgh…yz \(26 chars\)$/);
});

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);

test("no secrets are tracked in this repository", () => {
  const findings = tracked.filter((f) => fs.existsSync(f) && fs.statSync(f).isFile()).flatMap((f) => scanText(f, fs.readFileSync(f, "utf8")));
  assert.deepEqual(findings, []);
  const ignore = fs.readFileSync(".gitignore", "utf8");
  assert.match(ignore, /\.env\*?\.local|\.env\.local/, ".env.local is ignored");
});

test("workflows pin every action to a commit and grant least privilege", () => {
  const workflows = fs.readdirSync(".github/workflows").filter((f) => /\.ya?ml$/.test(f)).map((f) => `.github/workflows/${f}`);
  assert.ok(workflows.length >= 4);
  for (const f of workflows) {
    const y = fs.readFileSync(f, "utf8");
    assert.match(y, /^permissions:\s*$/m, `${f}: top-level permissions`);
    assert.doesNotMatch(y, /pull_request_target/, `${f}: no pull_request_target (it runs PR code with secrets)`);
    for (const m of y.matchAll(/uses:\s*([^\s#]+)/g)) {
      if (m[1].startsWith("./")) continue;
      assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]} must be pinned to a full commit SHA`);
    }
  }
  const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(ci, /npm run scan:secrets/);
  assert.match(ci, /npm run audit:deps/);
  assert.match(ci, /npm ci\b/);
});

test("Dependabot watches npm, the actions and the Docker image", () => {
  const d = fs.readFileSync(".github/dependabot.yml", "utf8");
  for (const eco of ["npm", "github-actions", "docker"]) assert.match(d, new RegExp(`package-ecosystem: ${eco}`));
});
