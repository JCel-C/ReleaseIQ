#!/usr/bin/env node
// ReleaseIQ backup tool. Runs inside the Docker image (deploy/start.ps1 -Backup / -Restore / -Backups)
// or from a checkout: node scripts/backup.mjs <command>
//
//   create                 back up the database now (safe while the app runs)
//   list                   show backups, newest first
//   verify  [file|latest]  decrypt to a temporary file and check it (the live database is not touched)
//   restore <file|latest>  replace the database with a backup. Stop the app first. The current
//                          database is kept as <name>.before-restore-<time>.
//
// Environment: DATABASE_PATH, BACKUP_DIR, BACKUP_KEY or SESSION_SECRET, BACKUP_KEEP.
// Note: this tool doesn't verify the audit hash chain; the app checks it when it takes a backup
// and the Audit screen checks it after a restore.

import fs from "node:fs";
import path from "node:path";
import { backupSecret, createBackup, listBackups, pruneBackups, restoreBackup, verifyBackup } from "../lib/backup/codec.mjs";

const dbPath = path.resolve(process.env.DATABASE_PATH || "data/releaseiq.db");
const dir = path.resolve(process.env.BACKUP_DIR || path.join(path.dirname(dbPath), "backups"));
const keep = Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP ?? 14)) || 14);
const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
const kb = (n) => `${Math.max(1, Math.round(n / 1024)).toLocaleString("en-GB")} KB`;

function pick(arg) {
  if (!arg || arg === "latest") {
    const b = listBackups(dir)[0];
    if (!b) throw new Error(`No backups in ${dir}`);
    return path.join(dir, b.file);
  }
  const candidates = [arg, path.join(dir, arg), path.join(dir, path.basename(arg))];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`Backup not found: ${arg} (looked in ${dir})`);
  return path.resolve(found);
}

function main([cmd, arg]) {
  switch (cmd) {
    case "create": {
      if (!fs.existsSync(dbPath)) throw new Error(`No database at ${dbPath}`);
      const sqlite = process.getBuiltinModule("node:sqlite");
      const db = new sqlite.DatabaseSync(dbPath);
      try {
        db.exec("PRAGMA busy_timeout = 5000");
        const m = createBackup(db, { dir, secret: backupSecret(), reason: "command" });
        const pruned = pruneBackups(dir, keep);
        console.log(`Backed up to ${path.join(dir, m.file)} (${kb(m.bytes)}; ${people(m.checks.users)}, ${m.checks.repositories} repositories, ${m.checks.auditEvents} audit events)`);
        if (pruned.length) console.log(`Removed ${pruned.length} older backup(s); keeping the newest ${keep}.`);
      } finally {
        db.close();
      }
      return;
    }
    case "list": {
      const all = listBackups(dir);
      if (!all.length) return console.log(`No backups yet in ${dir}`);
      console.log(`${all.length} backup(s) in ${dir}, newest first:`);
      for (const b of all) console.log(`  ${b.file}  ${b.createdAt}  ${kb(b.bytes)}  ${b.reason}${b.checks && b.checks.auditChainOk === false ? "  (audit chain NOT intact)" : ""}`);
      return;
    }
    case "verify": {
      const file = pick(arg);
      const r = verifyBackup(file, backupSecret());
      console.log(`OK: ${path.basename(file)} decrypts and passes the integrity check (${r.tables} tables, ${people(r.users)}, ${r.repositories} repositories, ${r.auditEvents} audit events).`);
      return;
    }
    case "restore": {
      if (!arg) throw new Error("Say which backup to restore: a file name, or 'latest'.");
      const file = pick(arg);
      const r = restoreBackup(file, dbPath, backupSecret());
      console.log(`Restored ${path.basename(file)} to ${dbPath}.`);
      console.log(`  ${people(r.users)}, ${r.repositories} repositories, ${r.auditEvents} audit events.`);
      if (r.keptAs) console.log(`  The previous database is kept as ${r.keptAs}`);
      console.log("Start the app again, then check the audit chain on the Audit screen.");
      return;
    }
    default:
      console.log("Usage: node scripts/backup.mjs create | list | verify [file|latest] | restore <file|latest>");
      process.exitCode = cmd ? 1 : 0;
  }
}

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(`Backup tool: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
