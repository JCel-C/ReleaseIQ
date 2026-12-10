// Azure deployment (deploy/azure, .github/workflows/deploy.yml): static checks on the template, scripts and
// workflow, plus the pure helpers in riq.sh run through bash. CI also compiles the Bicep and runs shellcheck.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";

const read = (f: string) => fs.readFileSync(f, "utf8");
const riq = (fn: string, ...args: string[]): { ok: boolean; out: string } => {
  try {
    const out = execFileSync("bash", ["-c", `source deploy/azure/riq.sh; ${fn} "$@"`, "riq", ...args], { encoding: "utf8" });
    return { ok: true, out };
  } catch {
    return { ok: false, out: "" };
  }
};

test("riq.sh: Key Vault names, image tags and input checks", () => {
  execFileSync("bash", ["-n", "deploy/azure/riq.sh"]);
  execFileSync("bash", ["-n", "deploy/azure/cloud-init.sh"]);
  assert.equal(riq("env_name", "SESSION-SECRET").out, "SESSION_SECRET");
  assert.equal(riq("env_name", "STRIPE-PRICE-TEAM-YEARLY").out, "STRIPE_PRICE_TEAM_YEARLY");
  assert.equal(riq("image_tag", "v1.2.0").out, "1.2.0");
  assert.equal(riq("image_tag", "sha-abc1234").out, "sha-abc1234");
  assert.equal(riq("image_tag", "latest").out, "latest");
  for (const v of ["v1.2.0", "1.2.0", "v2.0.0-rc.1", "sha-abc1234", "latest"]) assert.ok(riq("valid_version", v).ok, v);
  for (const v of ["", "main", "v1.2", "latest; rm -rf /", "$(id)", "sha-XYZ1234", "../1.0.0"]) assert.ok(!riq("valid_version", v).ok, v);
  for (const b of ["latest", "releaseiq-2026-12-07T02-00-00Z.riqbak"]) assert.ok(riq("valid_backup", b).ok, b);
  for (const b of ["", "../etc/passwd.riqbak", "x.db", "a b.riqbak", ".hidden.riqbak", "$(id).riqbak"]) assert.ok(!riq("valid_backup", b).ok, b);
  for (const r of ["main", "v1.2.0", "a".repeat(40).replace(/a/g, "f")]) assert.ok(riq("valid_ref", r).ok, r);
  for (const r of ["", "../x", "a b", "-x"]) assert.ok(!riq("valid_ref", r).ok, r);
});

test("riq.sh: settings are written literally, or skipped when they can't be", () => {
  assert.equal(riq("env_line", "PUBLIC_URL", "https://releaseiq.example.com").out, "PUBLIC_URL='https://releaseiq.example.com'\n");
  assert.equal(riq("env_line", "X", "a$b`c\\d").out, "X='a$b`c\\d'\n", "no interpolation inside single quotes");
  assert.ok(!riq("env_line", "X", "it's").ok);
  assert.ok(!riq("env_line", "X", "two\nlines").ok);
  const s = read("deploy/azure/riq.sh");
  assert.match(s, /^set -euo pipefail$/m);
  assert.match(s, /GHCR-TOKEN\)/, "registry token is kept out of the app's environment");
  assert.match(s, /RIQ_CONFIRM:-}" = RESTORE/, "restore needs confirmation");
  assert.match(s, /--allow-empty/, "deploy refuses to start without a database unless asked");
});

test("Bicep: South Africa, no inbound access, locked-down storage and vault, deploy only from the environment", () => {
  const b = read("deploy/azure/main.bicep");
  assert.match(b, /param location string = 'southafricanorth'/);
  // the only inbound rule is the optional SSH one, present only when an address is given
  assert.equal((b.match(/direction: 'Inbound'/g) ?? []).length, 1);
  assert.match(b, /securityRules: empty\(sshSourceAddress\) \? \[\] :/);
  assert.match(b, /disablePasswordAuthentication: true/);
  assert.match(b, /securityType: 'TrustedLaunch'/);
  assert.match(b, /allowBlobPublicAccess: false/);
  assert.match(b, /allowSharedKeyAccess: false/);
  assert.match(b, /minimumTlsVersion: 'TLS1_2'/);
  assert.match(b, /Standard_GRS/, "backups replicate within South Africa");
  assert.match(b, /enableRbacAuthorization: true/);
  assert.match(b, /enablePurgeProtection: true/);
  assert.match(b, /subject: 'repo:\$\{empty\(githubSubjectRepository\) \? githubRepository : githubSubjectRepository\}:environment:\$\{githubEnvironment\}'/, "only the production environment of this repository signs in");
  assert.match(b, /scope: vm\s+name: guid\(vm\.id, deployer\.id/, "GitHub's identity may act on the VM only");
  assert.match(b, /deleteOption: 'Detach'/, "data disk survives deleting the VM");
  for (const p of ["__KEY_VAULT__", "__STORAGE_ACCOUNT__", "__BACKUP_CONTAINER__", "__IMAGE_REPOSITORY__", "__RAW_BASE__", "__BOOTSTRAP_REF__"]) {
    assert.ok(read("deploy/azure/cloud-init.sh").includes(p), `cloud-init uses ${p}`);
    assert.ok(b.includes(`'${p}'`), `main.bicep fills ${p}`);
  }
  assert.doesNotMatch(read("deploy/azure/cloud-init.sh"), /riq\.sh (deploy|restore)/, "first boot never starts the app");
});

test("compose: images pinned, local port only, the tunnel gets only its token", () => {
  const c = read("deploy/azure/compose.yml");
  assert.match(c, /cloudflare\/cloudflared:\d{4}\.\d+\.\d+/);
  assert.doesNotMatch(c, /:latest/);
  assert.match(c, /"127\.0\.0\.1:3000:3000"/);
  const tunnel = c.slice(c.indexOf("  tunnel:"));
  assert.match(tunnel, /tunnel\.env/);
  assert.doesNotMatch(tunnel, /app\.env/);
  assert.match(tunnel, /condition: service_healthy/);
});

test("deploy workflow: protected environment, OIDC, inputs validated and never interpolated into scripts", () => {
  const w = read(".github/workflows/deploy.yml");
  assert.match(w, /environment:\s+name: production/);
  assert.match(w, /id-token: write/);
  assert.match(w, /cancel-in-progress: false/);
  assert.match(w, /\[ "\$CONFIRM" = RESTORE \]/);
  assert.match(w, /confirm=""; \[ "\$ACTION" = restore \] && confirm="\$CONFIRM"/, "the confirm box is ignored except for restore");
  assert.ok(w.indexOf("Invalid confirm value") < w.indexOf("RIQ_CONFIRM='$confirm'"), "confirm is checked before it reaches the VM script");
  assert.doesNotMatch(w, /AZURE_CLIENT_SECRET|creds:/, "no stored Azure password");
  // ${{ inputs.* }} only in env:/with:/name: values, never inside run: scripts
  for (const line of w.split("\n").filter((l) => l.includes("${{ inputs."))) {
    assert.match(line, /^\s+(name|[A-Z_]+|version):\s/, `inputs only via env: ${line.trim()}`);
  }
  const d = read(".github/workflows/docker.yml");
  assert.match(d, /uses: \.\/\.github\/workflows\/deploy\.yml/);
  assert.match(d, /startsWith\(github\.ref, 'refs\/tags\/v'\) && vars\.AZURE_VM_NAME != ''/);
});
