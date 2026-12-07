import type { DatabaseSync } from "node:sqlite";

export interface DatabaseCheck {
  integrity: string;
  ok: boolean;
  tables: number;
  users: number;
  repositories: number;
  auditEvents: number;
}

export interface BackupManifest {
  file: string;
  createdAt: string;
  reason: string;
  bytes: number;
  databaseBytes?: number;
  sha256?: string;
  databaseSha256?: string;
  encryption?: string;
  checks?: DatabaseCheck & Record<string, unknown>;
}

export const EXTENSION: string;
export function backupSecret(env?: Record<string, string | undefined>): string;
export function seal(plain: Buffer, secret: string): Buffer;
export function unseal(sealed: Buffer, secret: string): Buffer;
export function snapshot(db: DatabaseSync, file: string): void;
export function inspectDatabase(file: string): DatabaseCheck;
export function createBackup(
  db: DatabaseSync,
  o: { dir: string; secret: string; now?: number; reason?: string; inspect?: (snapshotPath: string) => Record<string, unknown> },
): BackupManifest;
export function listBackups(dir: string): BackupManifest[];
export function pruneBackups(dir: string, keep: number): string[];
export function verifyBackup(file: string, secret: string): DatabaseCheck & { createdAt: string | null; databaseBytes: number };
export function restoreBackup(file: string, target: string, secret: string, now?: number): DatabaseCheck & { createdAt: string | null; databaseBytes: number; keptAs: string | null };
