import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * Error tracking without a third-party service: errors are grouped by fingerprint and kept in our
 * own database (customers' data never leaves the platform). Scrubbing and fingerprinting are pure.
 */
export type ErrorSource = "server" | "client";

export interface ErrorInput {
  source: ErrorSource;
  message: string;
  stack?: string | null;
  route?: string | null;
}

export interface ErrorGroup {
  id: number;
  fingerprint: string;
  source: ErrorSource;
  message: string;
  route: string | null;
  sampleStack: string | null;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

const MAX_MESSAGE = 500;
const MAX_STACK = 4000;

/** Remove secrets and personal data before anything is stored or sent in an alert. */
export function scrub(text: string): string {
  return text
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[token]")
    .replace(/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}\b/g, "[key]")
    .replace(/\bwhsec_[A-Za-z0-9]{8,}\b/g, "[key]")
    .replace(/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, "$1 [redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, "[jwt]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/([?&](?:code|state|token|secret|key|password|sig|signature)=)[^&\s"']+/gi, "$1[redacted]");
}

/** Route without ids or query strings: /releases/live-42?x=1 → /releases/live-:id */
export function normaliseRoute(route: string | null | undefined): string | null {
  if (!route) return null;
  const m = /^([A-Z]+) (.*)$/.exec(route); // "POST /api/x" keeps its method
  if (m) return `${m[1]} ${normaliseRoute(m[2])}`;
  let path = route;
  try {
    path = new URL(route, "http://x").pathname;
  } catch {
    path = route.split("?")[0];
  }
  return path
    .split("/")
    .map((seg) => seg.replace(/^(.*?-)?\d+(-\d+)*$/, (_m, pre) => `${pre ?? ""}:id`).replace(/^[0-9a-f]{16,}$/i, ":hash"))
    .join("/")
    .slice(0, 200);
}

/** The same bug gives the same fingerprint: numbers, ids and quoted values don't matter. */
export function fingerprint(e: ErrorInput): string {
  const message = scrub(e.message)
    .replace(/0x[0-9a-f]+/gi, "N")
    .replace(/\b[0-9a-f]{8,}\b/gi, "H")
    .replace(/\d+/g, "N")
    .replace(/(["'`]).*?\1/g, "S")
    .trim()
    .slice(0, 200);
  const frame = (e.stack ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("at ") && !l.includes("node_modules") && !l.includes("node:"))
    ?.replace(/:\d+:\d+\)?$/, "")
    .replace(/\?[^)\s]*/, "") ?? "";
  return createHash("sha256").update(`${e.source}|${normaliseRoute(e.route) ?? ""}|${message}|${frame}`).digest("hex").slice(0, 32);
}

type Row = { id: number; fingerprint: string; source: ErrorSource; message: string; route: string | null; sample_stack: string | null; count: number; first_seen_at: string; last_seen_at: string; resolved_at: string | null; resolved_by: string | null };
const toGroup = (r: Row): ErrorGroup => ({ id: r.id, fingerprint: r.fingerprint, source: r.source, message: r.message, route: r.route, sampleStack: r.sample_stack, count: r.count, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, resolvedAt: r.resolved_at, resolvedBy: r.resolved_by });

/**
 * Store one occurrence. `isNew` is true the first time a fingerprint is seen, and again when an
 * error a platform admin marked resolved comes back (`reopened`): those are worth an alert.
 */
export function recordError(db: DatabaseSync, input: ErrorInput, now = Date.now()): { group: ErrorGroup; isNew: boolean; reopened: boolean } {
  const at = new Date(now).toISOString();
  const fp = fingerprint(input);
  const message = scrub(String(input.message || "Unknown error")).slice(0, MAX_MESSAGE);
  const stack = input.stack ? scrub(String(input.stack)).slice(0, MAX_STACK) : null;
  const route = normaliseRoute(input.route);
  const existing = db.prepare(`SELECT * FROM error_groups WHERE fingerprint = ?`).get(fp) as unknown as Row | undefined;
  let id: number;
  let reopened = false;
  if (existing) {
    reopened = Boolean(existing.resolved_at);
    db.prepare(`UPDATE error_groups SET count = count + 1, last_seen_at = ?, sample_stack = COALESCE(?, sample_stack), resolved_at = NULL, resolved_by = NULL WHERE id = ?`).run(at, stack, existing.id);
    id = existing.id;
  } else {
    id = Number(db.prepare(`INSERT INTO error_groups (fingerprint, source, message, route, sample_stack, count, first_seen_at, last_seen_at) VALUES (?,?,?,?,?,1,?,?)`).run(fp, input.source, message, route, stack, at, at).lastInsertRowid);
  }
  db.prepare(`INSERT INTO error_hits (group_id, at) VALUES (?, ?)`).run(id, at);
  const group = toGroup(db.prepare(`SELECT * FROM error_groups WHERE id = ?`).get(id) as unknown as Row);
  return { group, isNew: !existing, reopened };
}

export function listErrorGroups(db: DatabaseSync, o: { includeResolved?: boolean; limit?: number } = {}): ErrorGroup[] {
  const rows = db.prepare(`SELECT * FROM error_groups ${o.includeResolved ? "" : "WHERE resolved_at IS NULL"} ORDER BY last_seen_at DESC LIMIT ?`).all(Math.min(500, o.limit ?? 50)) as unknown as Row[];
  return rows.map(toGroup);
}

export function resolveErrorGroup(db: DatabaseSync, id: number, actor: string, now = Date.now()): ErrorGroup | null {
  db.prepare(`UPDATE error_groups SET resolved_at = ?, resolved_by = ? WHERE id = ?`).run(new Date(now).toISOString(), actor, id);
  const r = db.prepare(`SELECT * FROM error_groups WHERE id = ?`).get(id) as unknown as Row | undefined;
  return r ? toGroup(r) : null;
}

/** Occurrences in the last `minutes` (all errors). */
export function recentErrorCount(db: DatabaseSync, minutes: number, now = Date.now()): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM error_hits WHERE at > ?`).get(new Date(now - minutes * 60_000).toISOString()) as unknown as { n: number }).n;
}

/** Keep 24 hours of hits and 90 days of groups nobody has seen since. */
export function pruneErrors(db: DatabaseSync, now = Date.now()) {
  db.prepare(`DELETE FROM error_hits WHERE at < ?`).run(new Date(now - 24 * 3600_000).toISOString());
  db.prepare(`DELETE FROM error_groups WHERE last_seen_at < ?`).run(new Date(now - 90 * 86400_000).toISOString());
}
