import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { stripeConfig, stripeRequest, type StripeConfig } from "../billing/stripe";
import { transaction } from "../db";
import { createZip } from "../delivery/zip";
import { audit, erasureDigest, type ErasedLink } from "../governance/audit";
import { publish } from "../live/bus";
import { clientForUser } from "../live/sync";
import { appConfig, deleteInstallation, listInstallations, workspacesForInstallation } from "../github/app";
import { removeWebhook } from "../live/webhooks";
import { GitHubError } from "../server/github";
import { sendAlert } from "../monitoring/alerts";
import { consoleUrl } from "../monitoring/capture";
import { isPlatformAdmin, orgOf, type Organization } from "../org";
import { placeholders, SCOPED_TABLES } from "./scope";

/**
 * Customers' data rights: download everything (a ZIP of JSON files with a SHA-256 manifest) and
 * delete the organisation. Deletion is scheduled with a grace period (the organisation is
 * read-only meanwhile and the deletion can be cancelled), then carried out by the scheduler:
 * GitHub webhooks and the Stripe subscription are removed, every row is deleted, and the audit
 * events are erased leaving only their sealed chain links (lib/governance/audit.ts).
 */

export const DELETION_GRACE_DAYS = 14;

export class PrivacyError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const params = (where: string, ownerId: number) => Array<number>(placeholders(where)).fill(ownerId);
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const changed = (ownerId: number, title: string) => publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title, href: "/organisation" });

// ------------------------------------------------------------------ export

export interface ExportResult {
  filename: string;
  zip: Uint8Array;
  counts: Record<string, number>;
}

const README = (org: Organization, at: string, counts: Record<string, number>) => `Release Steward data export
=====================

Organisation: ${org.name} (${org.slug})
Created:      ${at}

This archive holds all of your organisation's data in Release Steward:

  data/<table>.json   one file per kind of record, as stored (JSON arrays; dates are UTC ISO 8601;
                      some columns hold JSON text, e.g. labels, settings, assessment signals)
  audit-log.csv       your audit log, oldest first, with the hash chain (prev_hash, hash)
  manifest.json       SHA-256 of every file in this archive, and row counts

Left out on purpose: secrets (encrypted access tokens, client secrets, authenticator keys,
recovery codes) and sign-in sessions. Nothing else is held back.

Rows per file:
${Object.entries(counts).map(([t, n]) => `  ${t.padEnd(26)} ${n}`).join("\n")}
`;

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Everything the organisation has in Release Steward, as a ZIP. */
export function exportOrganisation(db: DatabaseSync, ownerId: number, actor: string, o: { now?: Date } = {}): ExportResult {
  const org = orgOf(db, ownerId);
  if (!org) throw new PrivacyError("Organisation not found", 404);
  const at = (o.now ?? new Date()).toISOString();
  const enc = new TextEncoder();
  const files: { path: string; data: Uint8Array }[] = [];
  const counts: Record<string, number> = {};
  let auditRows: Record<string, unknown>[] = [];
  for (const t of SCOPED_TABLES) {
    if (t.internal) continue;
    const rows = db.prepare(`SELECT * FROM ${t.table} WHERE ${t.where} ORDER BY rowid`).all(...params(t.where, ownerId)) as Record<string, unknown>[];
    const clean = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.endsWith("_enc") && !t.omit?.includes(k))));
    counts[t.table] = clean.length;
    if (t.table === "audit_events") auditRows = clean;
    files.push({ path: `data/${t.table}.json`, data: enc.encode(`${JSON.stringify(clean, null, 2)}\n`) });
  }
  const cols = ["id", "at", "actor", "action", "subject", "summary", "details", "repository_id", "prev_hash", "hash"];
  files.push({ path: "audit-log.csv", data: enc.encode(`${cols.join(",")}\n${auditRows.map((r) => cols.map((c) => csvCell(r[c])).join(",")).join("\n")}\n`) });
  files.push({ path: "README.txt", data: enc.encode(README(org, at, counts)) });
  const manifest = { organisation: { id: org.id, name: org.name, slug: org.slug }, generatedAt: at, generatedBy: actor, counts, files: files.map((f) => ({ path: f.path, bytes: f.data.length, sha256: sha256(f.data) })) };
  files.push({ path: "manifest.json", data: enc.encode(`${JSON.stringify(manifest, null, 2)}\n`) });
  const zip = createZip(files, at);
  audit(db, { userId: ownerId, actor, action: "organisation.exported", subject: org.name, summary: `Downloaded all of the organisation's data (${Object.values(counts).reduce((a, b) => a + b, 0).toLocaleString("en-GB")} records)`, details: { sha256: sha256(zip), bytes: zip.length } });
  return { filename: `releasesteward-${org.slug}-${at.slice(0, 10)}.zip`, zip, counts };
}

// ------------------------------------------------------------------ deletion requests

export interface DeletionRow {
  id: number;
  orgId: number;
  ownerUserId: number;
  orgName: string;
  requestedBy: string | null;
  requestedAt: string;
  deleteAfter: string;
  cancelledAt: string | null;
  completedAt: string | null;
}
type Raw = { id: number; org_id: number; owner_user_id: number; org_name: string; requested_by: string | null; requested_at: string; delete_after: string; cancelled_at: string | null; completed_at: string | null };
const toRow = (r: Raw): DeletionRow => ({ id: r.id, orgId: r.org_id, ownerUserId: r.owner_user_id, orgName: r.org_name, requestedBy: r.requested_by, requestedAt: r.requested_at, deleteAfter: r.delete_after, cancelledAt: r.cancelled_at, completedAt: r.completed_at });

export function pendingDeletion(db: DatabaseSync, ownerId: number): DeletionRow | null {
  const r = db.prepare(`SELECT * FROM org_deletions WHERE owner_user_id = ? AND cancelled_at IS NULL AND completed_at IS NULL ORDER BY id DESC LIMIT 1`).get(ownerId) as unknown as Raw | undefined;
  return r ? toRow(r) : null;
}

const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

type StripeOpts = { fetch?: typeof fetch; stripe?: StripeConfig };

/** Ask Stripe to stop (or resume) renewing, so nobody is charged for a period after deletion. Best effort. */
async function setRenewal(db: DatabaseSync, orgId: number, cancel: boolean, o: StripeOpts): Promise<string | null> {
  const b = db.prepare(`SELECT subscription_id, status FROM org_billing WHERE org_id = ?`).get(orgId) as unknown as { subscription_id: string | null; status: string | null } | undefined;
  const cfg = o.stripe ?? stripeConfig();
  if (!b?.subscription_id || !cfg.secretKey || !["active", "trialing", "past_due"].includes(b.status ?? "")) return null;
  try {
    await stripeRequest(cfg, "POST", `/v1/subscriptions/${encodeURIComponent(b.subscription_id)}`, { cancel_at_period_end: cancel }, { fetch: o.fetch });
    return null;
  } catch (e) {
    return `Stripe: ${e instanceof Error ? e.message : e}`;
  }
}

/**
 * Schedule the organisation's deletion. The owner must type the organisation's name. Release Steward
 * (platform admins) can choose a shorter grace period, e.g. 0 when a contract has ended.
 */
export async function requestDeletion(db: DatabaseSync, ownerId: number, actor: string, input: { confirmName?: unknown; graceDays?: number; byPlatform?: boolean }, o: StripeOpts & { now?: Date } = {}): Promise<DeletionRow & { warning: string | null }> {
  const org = orgOf(db, ownerId);
  if (!org) throw new PrivacyError("Organisation not found", 404);
  if (pendingDeletion(db, ownerId)) throw new PrivacyError("This organisation is already scheduled for deletion", 409);
  if (typeof input.confirmName !== "string" || input.confirmName.trim() !== org.name) throw new PrivacyError(`Type the organisation's name (${org.name}) exactly to confirm`);
  const days = input.byPlatform ? Math.max(0, Math.min(90, Math.floor(input.graceDays ?? DELETION_GRACE_DAYS))) : DELETION_GRACE_DAYS;
  const now = o.now ?? new Date();
  const after = new Date(now.getTime() + days * 86400_000).toISOString();
  const id = Number(db.prepare(`INSERT INTO org_deletions (org_id, owner_user_id, org_name, requested_by, requested_at, delete_after) VALUES (?, ?, ?, ?, ?, ?)`).run(org.id, ownerId, org.name, actor, now.toISOString(), after).lastInsertRowid);
  const warning = await setRenewal(db, org.id, true, o);
  const who = input.byPlatform ? `Release Steward (${actor})` : actor;
  audit(db, { userId: ownerId, actor: who, action: "organisation.deletion_requested", subject: org.name, summary: days ? `Scheduled the organisation and all its data for deletion on ${fmt(after)}` : "Scheduled the organisation and all its data for deletion now", details: { deletionId: id, deleteAfter: after, graceDays: days, ...(warning ? { warning } : {}) } });
  changed(ownerId, "Organisation scheduled for deletion");
  void sendAlert(db, { key: `deletion:${org.id}`, title: `Deletion requested: ${org.name}`, text: `${who} scheduled ${org.name} for deletion on ${fmt(after)}.${warning ? ` ${warning}` : ""}`, severity: "info", url: consoleUrl() });
  return { ...pendingDeletion(db, ownerId)!, warning };
}

export async function cancelDeletion(db: DatabaseSync, ownerId: number, actor: string, o: StripeOpts & { now?: Date; byPlatform?: boolean } = {}): Promise<{ warning: string | null }> {
  const d = pendingDeletion(db, ownerId);
  if (!d) throw new PrivacyError("There's no deletion to cancel", 404);
  db.prepare(`UPDATE org_deletions SET cancelled_by = ?, cancelled_at = ? WHERE id = ?`).run(actor, (o.now ?? new Date()).toISOString(), d.id);
  const warning = await setRenewal(db, d.orgId, false, o);
  audit(db, { userId: ownerId, actor: o.byPlatform ? `Release Steward (${actor})` : actor, action: "organisation.deletion_cancelled", subject: d.orgName, summary: "Cancelled the organisation's deletion", details: { deletionId: d.id, ...(warning ? { warning } : {}) } });
  changed(ownerId, "Organisation deletion cancelled");
  return { warning };
}

// ------------------------------------------------------------------ carrying it out

export interface PurgeResult {
  deletionId: number;
  orgId: number;
  rows: Record<string, number>;
  people: number;
  auditErased: number;
  warnings: string[];
}

/** People who leave with the organisation: members not in another organisation and not platform admins. */
function departingPeople(db: DatabaseSync, ownerId: number): number[] {
  const ids = (db.prepare(`SELECT ? AS id UNION SELECT user_id FROM team_members WHERE owner_user_id = ? AND user_id IS NOT NULL`).all(ownerId, ownerId) as { id: number }[]).map((r) => Number(r.id));
  return ids.filter((id) => {
    if (id === ownerId) return true;
    const u = db.prepare(`SELECT login FROM users WHERE id = ?`).get(id) as unknown as { login: string } | undefined;
    if (!u || isPlatformAdmin(u.login)) return false;
    if (db.prepare(`SELECT 1 FROM organizations WHERE owner_user_id = ?`).get(id)) return false;
    return !db.prepare(`SELECT 1 FROM team_members WHERE user_id = ? AND owner_user_id <> ?`).get(id, ownerId);
  });
}

/** Delete the organisation now. Outside calls (GitHub, Stripe) are best effort and never stop the deletion. */
export async function purgeOrganisation(db: DatabaseSync, deletionId: number, actor: string, o: StripeOpts & { now?: Date } = {}): Promise<PurgeResult> {
  const d = db.prepare(`SELECT * FROM org_deletions WHERE id = ?`).get(deletionId) as unknown as Raw | undefined;
  if (!d || d.cancelled_at || d.completed_at) throw new PrivacyError("That deletion isn't pending", 409);
  const ownerId = d.owner_user_id;
  const now = o.now ?? new Date();
  const warnings: string[] = [];

  // 1. Stop GitHub sending events for these repositories.
  const gh = await clientForUser(db, ownerId).catch((e) => {
    warnings.push(`GitHub login: ${e instanceof Error ? e.message : e}`);
    return null;
  });
  const repos = db.prepare(`SELECT r.id, r.full_name, w.hook_id FROM repositories r LEFT JOIN repository_webhooks w ON w.repository_id = r.id WHERE r.user_id = ?`).all(ownerId) as unknown as { id: number; full_name: string; hook_id: number | null }[];
  for (const r of repos) {
    if (!gh || !r.hook_id) continue; // repositories read through the GitHub App have no repository webhook
    const err = await removeWebhook(gh, r.full_name, r.hook_id);
    if (err) warnings.push(`GitHub webhook on ${r.full_name}: ${err}`);
  }
  // Uninstall the GitHub App where no other workspace still uses that installation.
  if (appConfig().configured) {
    for (const i of listInstallations(db, ownerId)) {
      if (workspacesForInstallation(db, i.installation_id).some((w) => w !== ownerId)) continue;
      try {
        await deleteInstallation(i.installation_id);
      } catch (e) {
        if (!(e instanceof GitHubError && e.status === 404)) warnings.push(`GitHub App on ${i.account_login}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  // 2. End the subscription now (Stripe keeps its own financial records).
  const b = db.prepare(`SELECT subscription_id, status FROM org_billing WHERE org_id = ?`).get(d.org_id) as unknown as { subscription_id: string | null; status: string | null } | undefined;
  const cfg = o.stripe ?? stripeConfig();
  if (b?.subscription_id && cfg.secretKey && !["canceled", "incomplete_expired"].includes(b.status ?? "")) {
    try {
      await stripeRequest(cfg, "DELETE", `/v1/subscriptions/${encodeURIComponent(b.subscription_id)}`, {}, { fetch: o.fetch });
    } catch (e) {
      warnings.push(`Stripe subscription ${b.subscription_id}: ${e instanceof Error ? e.message : e}`);
    }
  }

  // 3. Delete every row and erase the audit events, in one transaction.
  const result = transaction(db, () => {
    const rows: Record<string, number> = {};
    for (const t of SCOPED_TABLES) rows[t.table] = Number((db.prepare(`SELECT COUNT(*) AS n FROM ${t.table} WHERE ${t.where}`).get(...params(t.where, ownerId)) as { n: number }).n);
    const people = departingPeople(db, ownerId);
    const marks = people.map(() => "?").join(",");
    const links = db.prepare(`SELECT id AS event_id, prev_hash, hash FROM audit_events WHERE user_id IN (${marks}) ORDER BY id`).all(...people) as unknown as ErasedLink[];
    const keep = db.prepare(`INSERT INTO audit_erasures (event_id, prev_hash, hash, deletion_id) VALUES (?, ?, ?, ?)`);
    for (const l of links) keep.run(l.event_id, l.prev_hash, l.hash, deletionId);
    db.prepare(`DELETE FROM audit_events WHERE user_id IN (${marks})`).run(...people);
    db.prepare(`DELETE FROM repositories WHERE user_id = ?`).run(ownerId); // cascades to everything imported and assessed
    db.prepare(`DELETE FROM incidents WHERE user_id = ?`).run(ownerId);
    db.prepare(`DELETE FROM team_members WHERE owner_user_id = ?`).run(ownerId);
    db.prepare(`DELETE FROM organizations WHERE owner_user_id = ?`).run(ownerId); // cascades to billing
    // The people (cascades to everything else stored per user: settings, connectors, sessions, MFA).
    const del = db.prepare(`DELETE FROM users WHERE id = ?`);
    for (const id of people) del.run(id);
    // Anything still left for this workspace is a bug in the scope list or the cascades: fail loudly.
    for (const t of SCOPED_TABLES) {
      const left = Number((db.prepare(`SELECT COUNT(*) AS n FROM ${t.table} WHERE ${t.where}`).get(...params(t.where, ownerId)) as { n: number }).n);
      if (left && t.table !== "users") throw new Error(`Deletion left ${left} row(s) in ${t.table}`);
    }
    const summary = { deletionId, orgId: d.org_id, rows, people: people.length, auditErased: links.length };
    db.prepare(`UPDATE org_deletions SET completed_at = ?, requested_by = NULL, cancelled_by = NULL, result = ? WHERE id = ?`).run(now.toISOString(), JSON.stringify({ ...summary, warnings }), deletionId);
    const sealed = audit(db, {
      userId: null,
      actor,
      action: "organisation.deleted",
      subject: `organisation #${d.org_id}`,
      summary: `Deleted organisation #${d.org_id} and all its data (${links.length} audit events erased; their chain links are kept)`,
      details: { deletionId, orgId: d.org_id, people: people.length, auditErased: links.length, erasureDigest: erasureDigest(links) },
      at: now.toISOString(),
    });
    if (!sealed) throw new Error("Couldn't record the deletion in the audit log");
    return summary;
  });
  void sendAlert(db, { key: `deletion:${d.org_id}`, title: `Organisation deleted: ${d.org_name}`, text: `All data for ${d.org_name} was deleted (${result.auditErased} audit events erased).${warnings.length ? ` Warnings: ${warnings.join("; ")}` : ""}`, severity: warnings.length ? "warning" : "info", url: consoleUrl() }, { force: true });
  return { ...result, warnings };
}

/** Carry out deletions whose grace period is over (the scheduler calls this). */
export async function runDueDeletions(db: DatabaseSync, o: StripeOpts & { now?: Date } = {}): Promise<PurgeResult[]> {
  const now = o.now ?? new Date();
  const due = db.prepare(`SELECT id FROM org_deletions WHERE cancelled_at IS NULL AND completed_at IS NULL AND delete_after <= ? ORDER BY id`).all(now.toISOString()) as unknown as { id: number }[];
  const done: PurgeResult[] = [];
  for (const { id } of due) done.push(await purgeOrganisation(db, id, "system", o));
  return done;
}

/** Deletions for the platform console. */
export function listDeletions(db: DatabaseSync, limit = 50): (DeletionRow & { result: PurgeResult | null })[] {
  return (db.prepare(`SELECT * FROM org_deletions ORDER BY id DESC LIMIT ?`).all(limit) as unknown as (Raw & { result: string | null })[]).map((r) => ({ ...toRow(r), result: r.result ? (JSON.parse(r.result) as PurgeResult) : null }));
}
