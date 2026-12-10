import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

/**
 * Local SQLite database using Node's built-in `node:sqlite` (Node ≥ 22.13).
 * No native dependency to compile, so it works out of the box on Windows/macOS/Linux.
 *
 * Loaded through process.getBuiltinModule so the Next.js bundler never tries to
 * resolve it. Server-only: import this module from route handlers / server code.
 */

type Db = DatabaseSync;

const globalForDb = globalThis as unknown as { __releaseiqDb?: Db };

export function databasePath() {
  const configured = process.env.DATABASE_PATH || "data/releaseiq.db";
  return configured === ":memory:" ? configured : path.resolve(process.cwd(), configured);
}

export function getDb(): Db {
  if (globalForDb.__releaseiqDb) return globalForDb.__releaseiqDb;

  const sqlite = process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined;
  if (!sqlite) {
    throw new Error(`Release Steward needs Node.js 22.13+ for the built-in SQLite driver (running ${process.version}).`);
  }

  const file = databasePath();
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });

  const db = new sqlite.DatabaseSync(file);
  db.exec(`${file === ":memory:" ? "" : "PRAGMA journal_mode = WAL; "}PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`);
  db.exec(fs.readFileSync(path.resolve(process.cwd(), "db/schema.sql"), "utf8"));

  globalForDb.__releaseiqDb = db; // survive Next.js hot reloads in dev
  return db;
}

/** Run fn inside a transaction; rolls back on error. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
