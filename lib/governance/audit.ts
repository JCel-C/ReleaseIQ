import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { canonicalJson } from "../delivery/evidence";

/**
 * Tamper-evident audit log. Every event is chained to the previous one:
 *   hash = sha256(prev_hash + canonical JSON of the event)
 * so changing or deleting any row breaks verification from that row on.
 *
 * The one sanctioned removal is deleting an organisation (lib/privacy): its events are removed and
 * only their chain links are kept in audit_erasures, sealed by a digest in the organisation.deleted
 * event. Verification walks those links, so the chain still proves nothing else was touched.
 */

export const GENESIS = "0".repeat(64);

export interface AuditInput {
  userId: number | null;
  actor: string;
  action: string;
  repositoryId?: number | null;
  subject?: string | null;
  summary: string;
  details?: Record<string, unknown>;
  at?: string;
}

export interface AuditRow {
  id: number;
  at: string;
  user_id: number | null;
  actor: string;
  action: string;
  repository_id: number | null;
  subject: string | null;
  summary: string;
  details: string;
  prev_hash: string;
  hash: string;
}

const body = (e: { at: string; user_id: number | null; actor: string; action: string; repository_id: number | null; subject: string | null; summary: string; details: string }) =>
  canonicalJson({ at: e.at, user_id: e.user_id, actor: e.actor, action: e.action, repository_id: e.repository_id, subject: e.subject, summary: e.summary, details: e.details }, 0);

export const chainHash = (prev: string, e: Parameters<typeof body>[0]) => createHash("sha256").update(prev + body(e)).digest("hex");

/** Append one event. Never throws: auditing must not break the action being audited. */
export function audit(db: DatabaseSync, e: AuditInput): AuditRow | null {
  try {
    const last = chainHead(db);
    const row = {
      at: e.at ?? new Date().toISOString(),
      user_id: e.userId,
      actor: e.actor,
      action: e.action,
      repository_id: e.repositoryId ?? null,
      subject: e.subject ?? null,
      summary: e.summary,
      details: canonicalJson(e.details ?? {}, 0).trim(),
    };
    const prev = last ?? GENESIS;
    const hash = chainHash(prev, row);
    const res = db
      .prepare(`INSERT INTO audit_events (at, user_id, actor, action, repository_id, subject, summary, details, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(row.at, row.user_id, row.actor, row.action, row.repository_id, row.subject, row.summary, row.details, prev, hash);
    return { id: Number(res.lastInsertRowid), ...row, prev_hash: prev, hash };
  } catch (err) {
    console.error(`[releaseiq] audit write failed: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** The newest link in the chain: the last event, or the last erased event's link if that is newer. */
function chainHead(db: DatabaseSync): string | null {
  const r = db.prepare(`SELECT hash FROM (SELECT id, hash FROM audit_events UNION ALL SELECT event_id AS id, hash FROM audit_erasures) ORDER BY id DESC LIMIT 1`).get() as unknown as { hash: string } | undefined;
  return r?.hash ?? null;
}

export interface ErasedLink {
  event_id: number;
  prev_hash: string;
  hash: string;
}

/** Seal for a batch of erased events (recorded in the organisation.deleted event's details). */
export const erasureDigest = (links: ErasedLink[]) =>
  createHash("sha256").update([...links].sort((a, b) => a.event_id - b.event_id).map((l) => `${l.event_id}:${l.prev_hash}:${l.hash}`).join("\n")).digest("hex");

export interface ChainVerification {
  ok: boolean;
  checked: number;
  /** Events removed when an organisation was deleted (links verified, content gone by design). */
  erased: number;
  brokenAt: number | null;
  reason?: string;
  head: string | null;
}

/** Recompute the whole chain, including the links of erased events and the seal of each erasure. */
export function verifyAuditChain(db: DatabaseSync): ChainVerification {
  const rows = db.prepare(`SELECT * FROM audit_events ORDER BY id`).all() as unknown as AuditRow[];
  const erased = db.prepare(`SELECT event_id, prev_hash, hash, deletion_id FROM audit_erasures ORDER BY event_id`).all() as unknown as (ErasedLink & { deletion_id: number })[];
  const head = chainHead(db);
  const fail = (brokenAt: number, reason: string): ChainVerification => ({ ok: false, checked: rows.length, erased: erased.length, brokenAt, reason, head });
  let prev = GENESIS;
  let i = 0;
  let j = 0;
  while (i < rows.length || j < erased.length) {
    if (j < erased.length && (i >= rows.length || erased[j].event_id < rows[i].id)) {
      const e = erased[j++];
      if (e.prev_hash !== prev) return fail(e.event_id, "An event was removed or altered around a deleted organisation's records (link mismatch).");
      prev = e.hash;
      continue;
    }
    const r = rows[i++];
    if (r.prev_hash !== prev) return fail(r.id, "An earlier event was removed or altered (link mismatch).");
    if (chainHash(prev, r) !== r.hash) return fail(r.id, "This event's content was altered after it was recorded.");
    prev = r.hash;
  }
  // Each erasure batch must match the seal recorded when the organisation was deleted.
  const batches = new Map<number, ErasedLink[]>();
  for (const e of erased) batches.set(e.deletion_id, [...(batches.get(e.deletion_id) ?? []), e]);
  for (const [deletionId, links] of batches) {
    const sealed = rows.find((r) => r.action === "organisation.deleted" && (JSON.parse(r.details) as { deletionId?: number }).deletionId === deletionId);
    const digest = sealed ? (JSON.parse(sealed.details) as { erasureDigest?: string }).erasureDigest : undefined;
    if (digest !== erasureDigest(links)) return fail(links[0].event_id, "The record of a deleted organisation's audit events doesn't match its seal.");
  }
  return { ok: true, checked: rows.length, erased: erased.length, brokenAt: null, head };
}

export interface AuditQuery {
  userId: number;
  action?: string; // prefix, e.g. "approval"
  repositoryId?: number;
  /** Events for these repositories plus workspace-wide ones (no repository). */
  repositoryIds?: number[] | null;
  q?: string;
  limit?: number;
  beforeId?: number;
}

export function listAudit(db: DatabaseSync, f: AuditQuery): AuditRow[] {
  const where = ["user_id = ?"];
  const args: (string | number)[] = [f.userId];
  if (f.action) { where.push("action LIKE ?"); args.push(`${f.action}%`); }
  if (f.repositoryId) { where.push("repository_id = ?"); args.push(f.repositoryId); }
  if (f.repositoryIds) { where.push(`(repository_id IS NULL${f.repositoryIds.length ? ` OR repository_id IN (${f.repositoryIds.map(() => "?").join(",")})` : ""})`); args.push(...f.repositoryIds); }
  if (f.q) { where.push("(summary LIKE ? OR subject LIKE ? OR actor LIKE ?)"); args.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  if (f.beforeId) { where.push("id < ?"); args.push(f.beforeId); }
  return db.prepare(`SELECT * FROM audit_events WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`).all(...args, Math.min(5000, f.limit ?? 200)) as unknown as AuditRow[];
}

export const AUDIT_CATEGORIES: { prefix: string; label: string }[] = [
  { prefix: "auth", label: "Sign-in" },
  { prefix: "repository", label: "Repositories" },
  { prefix: "sync", label: "Imports & syncs" },
  { prefix: "webhook", label: "Webhooks" },
  { prefix: "assessment", label: "Assessments" },
  { prefix: "approval", label: "Approvals" },
  { prefix: "policy", label: "Policies" },
  { prefix: "document", label: "Documents" },
  { prefix: "team", label: "Team" },
  { prefix: "settings", label: "Settings" },
  { prefix: "connector", label: "Connectors" },
  { prefix: "pipeline", label: "Pipelines" },
];
