#!/usr/bin/env node
// Scan every file tracked by git for credentials (lib/security/secrets.mjs). Exits 1 on a finding.
//   node scripts/scan-secrets.mjs          (CI runs this on every push and pull request)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { scanText } from "../lib/security/secrets.mjs";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const findings = [];
for (const f of files) {
  let text = "";
  let fd;
  try {
    // Open once and check/read through the same handle, so the file can't change in between.
    fd = fs.openSync(f, "r");
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 2_000_000) continue;
    text = fs.readFileSync(fd, "utf8");
  } catch {
    continue;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  findings.push(...scanText(f, text));
}
if (!findings.length) {
  console.log(`Secret scan: ${files.length} files, nothing found.`);
} else {
  console.error(`Secret scan: ${findings.length} possible secret(s):`);
  for (const x of findings) console.error(`  ${x.file}${x.line ? `:${x.line}` : ""}  ${x.label}${x.excerpt ? `  ${x.excerpt}` : ""}`);
  console.error("\nRemove the value (and rotate it if it was real). For a documented fake, end the line with: riq-allow-secret");
  process.exitCode = 1;
}
