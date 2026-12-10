// Backups: encrypted snapshot of a live database, checks in the manifest (integrity + audit chain),
// retention, verify, restore (keeping the previous database), wrong key and tampering refused.
// Uses a temporary folder; no network. Run with: npm test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "riq-backup-"));
process.env.DATABASE_PATH = path.join(tmp, "data", "releaseiq.db");
process.env.BACKUP_DIR = path.join(tmp, "backups");
process.env.BACKUP_KEEP = "3";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { audit } = await import("../lib/governance/audit");
const backup = await import("../lib/backup");
const codec = await import("../lib/backup/codec.mjs");

const db = getDb();
const u = q.upsertUser(db, { id: 5101, login: "carol", name: "Carol", email: "carol@example.com", avatar_url: "" });
for (let i = 0; i < 5; i++) audit(db, { userId: u.id, actor: "carol", action: "test.event", summary: `event ${i}` });
const T = Date.parse("2026-12-07T02:00:00Z");
const secret = process.env.SESSION_SECRET!;

test("a backup is encrypted, checked and described by a manifest", () => {
  const b = backup.runBackup(db, { now: T, reason: "test" });
  assert.match(b.file, /^releaseiq-2026-12-07T02-00-00Z\.riqbak$/);
  const file = path.join(process.env.BACKUP_DIR!, b.file);
  const raw = fs.readFileSync(file);
  assert.equal(raw.subarray(0, 8).toString(), "RIQBAK1\n");
  assert.ok(!raw.includes(Buffer.from("SQLite format 3")), "not readable without the key");
  assert.ok(!raw.includes(Buffer.from("carol@example.com")), "no plaintext data");
  assert.equal(b.checks?.ok, true);
  assert.equal(b.checks?.users, 1);
  assert.equal(b.checks?.auditEvents, 5);
  assert.equal(b.checks?.auditChainOk, true);
  assert.equal(b.reason, "test");
  assert.ok(fs.existsSync(file.replace(/\.riqbak$/, ".json")));
  assert.deepEqual(fs.readdirSync(process.env.BACKUP_DIR!).filter((f) => f.startsWith(".")), [], "no temporary files left behind");
});

test("status: newest first, stale after two intervals, due after one", () => {
  const s = backup.backupStatus(T + 3600_000);
  assert.equal(s.count, 1);
  assert.equal(s.stale, false);
  assert.equal(s.encryptedWith, "SESSION_SECRET");
  assert.equal(backup.backupDue(T + 23 * 3600_000), false);
  assert.equal(backup.backupDue(T + 24 * 3600_000), true);
  assert.equal(backup.backupStatus(T + 49 * 3600_000).stale, true);
});

test("only the newest BACKUP_KEEP backups are kept", () => {
  for (let d = 1; d <= 4; d++) backup.runBackup(db, { now: T + d * 86400_000, reason: "schedule" });
  const s = backup.backupStatus(T + 4 * 86400_000);
  assert.equal(s.count, 3);
  assert.equal(s.last?.createdAt, new Date(T + 4 * 86400_000).toISOString());
  assert.equal(fs.readdirSync(process.env.BACKUP_DIR!).filter((f) => f.endsWith(".json")).length, 3, "manifests pruned too");
});

test("verify decrypts and checks a backup without touching the live database", () => {
  const latest = path.join(process.env.BACKUP_DIR!, backup.backupStatus().last!.file);
  const r = codec.verifyBackup(latest, secret);
  assert.deepEqual([r.ok, r.users, r.auditEvents], [true, 1, 5]);
});

test("a wrong key or a changed file is refused with a clear message", () => {
  const latest = path.join(process.env.BACKUP_DIR!, backup.backupStatus().last!.file);
  assert.throws(() => codec.verifyBackup(latest, "another-secret-another-secret-another-1"), /key is different/);
  const copy = path.join(tmp, "tampered.riqbak");
  const buf = fs.readFileSync(latest);
  buf[buf.length - 10] ^= 0xff;
  fs.writeFileSync(copy, buf);
  assert.throws(() => codec.verifyBackup(copy, secret), /key is different|damaged/);
  fs.writeFileSync(path.join(tmp, "nope.riqbak"), "hello");
  assert.throws(() => codec.verifyBackup(path.join(tmp, "nope.riqbak"), secret), /isn't a Release Steward backup/);
});

test("restore replaces the database and keeps the previous one", () => {
  const latest = path.join(process.env.BACKUP_DIR!, backup.backupStatus().last!.file);
  // A separate database file standing in for a damaged/lost one
  const target = path.join(tmp, "restore", "releaseiq.db");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const broken = new sqlite.DatabaseSync(target);
  broken.exec("CREATE TABLE junk (x)");
  broken.close();

  const r = codec.restoreBackup(latest, target, secret, T);
  assert.deepEqual([r.users, r.auditEvents], [1, 5]);
  assert.ok(r.keptAs && fs.existsSync(r.keptAs), "previous database kept");
  const restored = new sqlite.DatabaseSync(target, { readOnly: true });
  assert.equal((restored.prepare("SELECT login FROM users").get() as { login: string }).login, "carol");
  restored.close();
});

test("the restore tool runs with plain Node (as in the Docker image)", async () => {
  const { execFileSync } = await import("node:child_process");
  const env = { ...process.env };
  const out = execFileSync(process.execPath, ["scripts/backup.mjs", "verify", "latest"], { env, encoding: "utf8" });
  assert.match(out, /^OK: releaseiq-.*\.riqbak decrypts and passes the integrity check \(\d+ tables, 1 person, 0 repositories, 5 audit events\)/);
  const list = execFileSync(process.execPath, ["scripts/backup.mjs", "list"], { env, encoding: "utf8" });
  assert.match(list, /3 backup\(s\)/);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
