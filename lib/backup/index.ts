import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { databasePath } from "../db";
import { verifyAuditChain } from "../governance/audit";
import { backupSecret, createBackup, listBackups, pruneBackups, type BackupManifest } from "./codec.mjs";

/**
 * Automated database backups for the app (format and restore: ./codec.mjs, scripts/backup.mjs).
 *
 *  BACKUP_DIR             where backups go (Docker: /backups, a folder on the host; default: data/backups)
 *  BACKUP_INTERVAL_HOURS  how often (default 24; 0 turns scheduled backups off)
 *  BACKUP_KEEP            how many to keep (default 14)
 *  BACKUP_KEY             encryption secret (default: SESSION_SECRET)
 */
export const backupDir = () => {
  if (process.env.BACKUP_DIR) return path.resolve(process.env.BACKUP_DIR);
  const db = databasePath();
  return db === ":memory:" ? path.resolve("data/backups") : path.join(path.dirname(db), "backups");
};
export const backupIntervalHours = () => {
  const n = Number(process.env.BACKUP_INTERVAL_HOURS ?? 24);
  return Number.isFinite(n) && n >= 0 ? n : 24;
};
export const backupKeep = () => Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP ?? 14)) || 14);

const g = globalThis as unknown as { __releaseiqBackup?: { running: boolean; lastError: string | null; lastErrorAt: string | null } };
const state = (g.__releaseiqBackup ??= { running: false, lastError: null, lastErrorAt: null });

export class BackupError extends Error {
  constructor(message: string, public status = 500) {
    super(message);
  }
}

/** Take a backup now: snapshot, integrity + audit-chain checks, encrypt, then keep the newest BACKUP_KEEP. */
export function runBackup(db: DatabaseSync, o: { reason?: string; now?: number; dir?: string } = {}): BackupManifest & { pruned: string[] } {
  if (state.running) throw new BackupError("A backup is already running", 409);
  state.running = true;
  const dir = o.dir ?? backupDir();
  try {
    const manifest = createBackup(db, {
      dir,
      secret: backupSecret(),
      now: o.now,
      reason: o.reason ?? "manual",
      inspect: (file) => {
        const sqlite = process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite");
        const snap = new sqlite.DatabaseSync(file, { readOnly: true });
        try {
          const chain = verifyAuditChain(snap);
          return { auditChainOk: chain.ok, auditChainHead: chain.head };
        } finally {
          snap.close();
        }
      },
    });
    const pruned = pruneBackups(dir, backupKeep());
    state.lastError = null;
    state.lastErrorAt = null;
    return { ...manifest, pruned };
  } catch (e) {
    state.lastError = e instanceof Error ? e.message : String(e);
    state.lastErrorAt = new Date(o.now ?? Date.now()).toISOString();
    throw e;
  } finally {
    state.running = false;
  }
}

export interface BackupStatus {
  dir: string;
  intervalHours: number;
  keep: number;
  encryptedWith: "BACKUP_KEY" | "SESSION_SECRET";
  count: number;
  totalBytes: number;
  last: BackupManifest | null;
  /** No backup within two intervals (or none at all while scheduled backups are on). */
  stale: boolean;
  lastError: string | null;
  lastErrorAt: string | null;
  backups: BackupManifest[];
}

export function backupStatus(now = Date.now()): BackupStatus {
  const dir = backupDir();
  const backups = listBackups(dir);
  const last = backups[0] ?? null;
  const interval = backupIntervalHours();
  const stale = interval > 0 && (!last || now - Date.parse(last.createdAt) > 2 * interval * 3600_000);
  return {
    dir,
    intervalHours: interval,
    keep: backupKeep(),
    encryptedWith: process.env.BACKUP_KEY ? "BACKUP_KEY" : "SESSION_SECRET",
    count: backups.length,
    totalBytes: backups.reduce((s, b) => s + (b.bytes ?? 0), 0),
    last,
    stale,
    lastError: state.lastError,
    lastErrorAt: state.lastErrorAt,
    backups,
  };
}

/** Is a scheduled backup due? (none yet, or the newest is at least one interval old) */
export function backupDue(now = Date.now()): boolean {
  const interval = backupIntervalHours();
  if (interval <= 0) return false;
  const last = listBackups(backupDir())[0];
  return !last || now - Date.parse(last.createdAt) >= interval * 3600_000;
}
