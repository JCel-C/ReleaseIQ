// Release Steward database backups: snapshot, seal (gzip + AES-256-GCM), verify, restore, retention.
//
// Plain JavaScript with Node built-ins only, so the same code runs inside the app (lib/backup/index.ts,
// the daily scheduler) and from the restore tool (scripts/backup.mjs) while the app is stopped.
// Types: codec.d.mts.
//
// File format (.riqbak): "RIQBAK1\n" | iv (12 bytes) | GCM tag (16 bytes) | ciphertext of gzip(database).
// The key is sha256("releaseiq-backup:" + BACKUP_KEY, or SESSION_SECRET when BACKUP_KEY is not set).
// Each backup has a manifest next to it (same name, .json): when, sizes, SHA-256, checks.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const MAGIC = Buffer.from("RIQBAK1\n", "utf8");
export const EXTENSION = ".riqbak";
const PREFIX = "releaseiq-";

function sqlite() {
  const m = process.getBuiltinModule?.("node:sqlite");
  if (!m) throw new Error(`Backups need Node.js 22.13+ (running ${process.version}).`);
  return m;
}

/** The secret backups are encrypted with: BACKUP_KEY, else SESSION_SECRET. */
export function backupSecret(env = process.env) {
  const s = env.BACKUP_KEY || env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("Set BACKUP_KEY or SESSION_SECRET (at least 32 characters) to encrypt backups.");
  return s;
}

const keyFor = (secret) => createHash("sha256").update(`releaseiq-backup:${secret}`).digest();

/** gzip + encrypt a database file's bytes. */
export function seal(plain, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(secret), iv);
  cipher.setAAD(MAGIC);
  const enc = Buffer.concat([cipher.update(gzipSync(plain, { level: 9 })), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), enc]);
}

/** Decrypt + gunzip. Throws a plain-English error for a wrong key or a damaged file. */
export function unseal(sealed, secret) {
  if (sealed.length < MAGIC.length + 28 || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This isn't a Release Steward backup file.");
  const iv = sealed.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = sealed.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const decipher = createDecipheriv("aes-256-gcm", keyFor(secret), iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(tag);
  let gz;
  try {
    gz = Buffer.concat([decipher.update(sealed.subarray(MAGIC.length + 28)), decipher.final()]);
  } catch {
    throw new Error("Can't decrypt this backup: the key is different (BACKUP_KEY / SESSION_SECRET) or the file is damaged.");
  }
  return gunzipSync(gz);
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const stamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, "-").replace(/-\d{3}Z$/, "Z");

/** Consistent copy of a live database (safe while the app is writing; WAL included). */
export function snapshot(db, file) {
  fs.rmSync(file, { force: true });
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
}

/** Open a database file read-only and check it: SQLite integrity, tables, row counts. */
export function inspectDatabase(file) {
  const db = new (sqlite().DatabaseSync)(file, { readOnly: true });
  try {
    const integrity = db.prepare("PRAGMA integrity_check").all().map((r) => Object.values(r)[0]).join("; ");
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    const count = (t) => (tables.includes(t) ? Number(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n) : 0);
    return { integrity, ok: integrity === "ok", tables: tables.length, users: count("users"), repositories: count("repositories"), auditEvents: count("audit_events") };
  } finally {
    db.close();
  }
}

/**
 * Back up a live database into `dir`. `inspect(snapshotPath)` may add checks to the manifest
 * (the app verifies the audit hash chain there). Returns the manifest.
 */
export function createBackup(db, { dir, secret, now = Date.now(), reason = "manual", inspect } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `${PREFIX}${stamp(now)}`;
  const tmp = path.join(dir, `.${name}.db`);
  try {
    snapshot(db, tmp);
    const check = inspectDatabase(tmp);
    if (!check.ok) throw new Error(`The database snapshot failed its integrity check: ${check.integrity}`);
    const extra = inspect ? inspect(tmp) : {};
    const plain = fs.readFileSync(tmp);
    const sealed = seal(plain, secret);
    const file = path.join(dir, `${name}${EXTENSION}`);
    fs.writeFileSync(`${file}.partial`, sealed);
    fs.renameSync(`${file}.partial`, file);
    const manifest = {
      file: path.basename(file),
      createdAt: new Date(now).toISOString(),
      reason,
      bytes: sealed.length,
      databaseBytes: plain.length,
      sha256: sha256(sealed),
      databaseSha256: sha256(plain),
      encryption: "AES-256-GCM, gzip",
      checks: { ...check, ...extra },
    };
    fs.writeFileSync(path.join(dir, `${name}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Every backup in `dir`, newest first (manifest when present, otherwise file facts). */
export function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(PREFIX) && f.endsWith(EXTENSION))
    .map((f) => {
      const m = path.join(dir, f.slice(0, -EXTENSION.length) + ".json");
      try {
        return JSON.parse(fs.readFileSync(m, "utf8"));
      } catch {
        const st = fs.statSync(path.join(dir, f));
        return { file: f, createdAt: st.mtime.toISOString(), bytes: st.size, reason: "unknown" };
      }
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Keep the newest `keep` backups; delete the rest (and their manifests). Returns deleted names. */
export function pruneBackups(dir, keep) {
  const removed = [];
  for (const b of listBackups(dir).slice(Math.max(1, keep))) {
    fs.rmSync(path.join(dir, b.file), { force: true });
    fs.rmSync(path.join(dir, b.file.slice(0, -EXTENSION.length) + ".json"), { force: true });
    removed.push(b.file);
  }
  return removed;
}

/** Decrypt a backup to a temporary file and check it, without touching the live database. */
export function verifyBackup(file, secret) {
  const sealed = fs.readFileSync(file);
  const manifestPath = file.slice(0, -EXTENSION.length) + ".json";
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
  if (manifest?.sha256 && manifest.sha256 !== sha256(sealed)) throw new Error("This backup doesn't match its manifest (SHA-256 differs): the file was changed or damaged.");
  const plain = unseal(sealed, secret);
  const tmp = path.join(path.dirname(file), `.verify-${process.pid}-${Date.now()}.db`);
  try {
    fs.writeFileSync(tmp, plain);
    const check = inspectDatabase(tmp);
    if (!check.ok) throw new Error(`The restored database failed its integrity check: ${check.integrity}`);
    return { ...check, createdAt: manifest?.createdAt ?? null, databaseBytes: plain.length };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Restore a backup over `target` (the app must be stopped). The current database is kept next to
 * it as `<name>.before-restore-<time>` so a restore can itself be undone.
 */
export function restoreBackup(file, target, secret, now = Date.now()) {
  const check = verifyBackup(file, secret);
  const plain = unseal(fs.readFileSync(file), secret);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let keptAs = null;
  if (fs.existsSync(target)) {
    keptAs = `${target}.before-restore-${stamp(now)}`;
    // Fold any WAL into the old file first so the kept copy is complete.
    const old = new (sqlite().DatabaseSync)(target);
    try { old.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } finally { old.close(); }
    fs.renameSync(target, keptAs);
  }
  for (const ext of ["-wal", "-shm"]) fs.rmSync(`${target}${ext}`, { force: true });
  fs.writeFileSync(`${target}.partial`, plain);
  fs.renameSync(`${target}.partial`, target);
  return { ...check, keptAs };
}
