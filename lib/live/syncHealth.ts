import type { DatabaseSync } from "node:sqlite";
import { BRAND } from "../brand";
import { contactConfig } from "../contact";
import { sendAlert } from "../monitoring/alerts";
import { orgState } from "../org";
import { platformMailConfig, sendPlatformMail, type PlatformMailConfig } from "../platformMail";
import { GitHubError } from "../server/github";
import { publicUrl } from "./publicUrl";

/**
 * Whether each repository is still syncing. The background sync tries every 2 minutes, so a lasting
 * problem is recorded once (`repository_sync_problems`) instead of on every attempt: one line in the
 * audit log, a banner in the app, a badge on the Platform console and one email to the owner.
 * The row is removed as soon as a sync works again.
 */

/** Failed syncs in a row before we say syncing has stopped (about 6 minutes; shorter blips stay quiet). */
export const STOPPED_AFTER = 3;
const DAY = 86_400_000;
const RETRY_EMAIL_MS = 6 * 3_600_000;

/** `access`: only the customer can fix it (log in again, add the GitHub App). `error`: anything else. */
export type SyncProblemKind = "access" | "error";

export interface SyncProblem {
  repositoryId: number;
  fullName: string;
  kind: SyncProblemKind;
  error: string;
  since: string;
  failures: number;
}

export function problemKind(e: unknown): SyncProblemKind {
  if (!(e instanceof GitHubError) || e.rateLimitResetAt || /rate limit/i.test(e.message)) return "error";
  // The app itself was refused: our key or id is wrong, not the customer's access.
  if (e.status === 401 && e.message.startsWith("GitHub App API")) return "error";
  return [401, 403, 404].includes(e.status) ? "access" : "error";
}

/** Record a failed sync. `isNew` is true for the first failure, and when the kind of problem changes. */
export function recordSyncProblem(db: DatabaseSync, repositoryId: number, kind: SyncProblemKind, error: string, now = new Date()): { isNew: boolean; failures: number } {
  const prev = db.prepare(`SELECT kind, failures FROM repository_sync_problems WHERE repository_id = ?`).get(repositoryId) as unknown as { kind: string; failures: number } | undefined;
  const at = now.toISOString();
  db.prepare(
    `INSERT INTO repository_sync_problems (repository_id, kind, error, since, last_failed_at, failures) VALUES (?, ?, ?, ?, ?, 1)
     ON CONFLICT(repository_id) DO UPDATE SET kind = excluded.kind, error = excluded.error, last_failed_at = excluded.last_failed_at, failures = failures + 1`,
  ).run(repositoryId, kind, error.slice(0, 500), at, at);
  return { isNew: !prev || prev.kind !== kind, failures: (prev?.failures ?? 0) + 1 };
}

/** A sync worked. Returns the problem it ended, if syncing had stopped. */
export function clearSyncProblem(db: DatabaseSync, repositoryId: number): { since: string } | null {
  const p = db.prepare(`SELECT since, failures FROM repository_sync_problems WHERE repository_id = ?`).get(repositoryId) as unknown as { since: string; failures: number } | undefined;
  if (!p) return null;
  db.prepare(`DELETE FROM repository_sync_problems WHERE repository_id = ?`).run(repositoryId);
  return p.failures >= STOPPED_AFTER ? { since: p.since } : null;
}

type Row = { repository_id: number; user_id: number; full_name: string; kind: SyncProblemKind; error: string; since: string; failures: number; notified_at: string | null; attempted_at: string | null };
const SELECT = `SELECT p.*, r.user_id, r.full_name FROM repository_sync_problems p JOIN repositories r ON r.id = p.repository_id WHERE p.failures >= ${STOPPED_AFTER}`;
const toProblem = (r: Row): SyncProblem => ({ repositoryId: r.repository_id, fullName: r.full_name, kind: r.kind, error: r.error, since: r.since, failures: r.failures });

/** A workspace's repositories whose syncing has stopped. */
export function stoppedSyncs(db: DatabaseSync, workspaceId: number): SyncProblem[] {
  return (db.prepare(`${SELECT} AND r.user_id = ? ORDER BY lower(r.full_name)`).all(workspaceId) as unknown as Row[]).map(toProblem);
}

// ------------------------------------------------------------------ telling the owner

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Pure: the email an organisation's owner gets when their repositories stop syncing. */
export function syncStoppedEmail(i: { name: string | null; organisation: string; repositories: string[]; connectUrl: string }): { subject: string; html: string } {
  const one = i.repositories.length === 1;
  const font = "font-family:Segoe UI,Arial,sans-serif";
  const first = (i.name ?? "").trim().split(/\s+/)[0] || "there";
  const shown = i.repositories.slice(0, 10);
  const more = i.repositories.length - shown.length;
  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:#0b1f3a;padding:18px 24px;${font};font-weight:600;font-size:18px;color:#ffffff">${esc(BRAND.name)}</td></tr>
<tr><td style="padding:22px 24px 8px;${font};font-size:15px;line-height:1.6;color:#0f172a">
<p style="margin:0 0 12px">Hi ${esc(first)},</p>
<p style="margin:0 0 12px">${esc(BRAND.name)} can no longer read ${one ? "this repository" : "these repositories"} for ${esc(i.organisation)}, so new changes aren't being scored:</p>
<ul style="margin:0 0 12px;padding-left:20px">${shown.map((r) => `<li>${esc(r)}</li>`).join("")}${more > 0 ? `<li>and ${more} more</li>` : ""}</ul>
<p style="margin:0 0 12px">To fix it, open the Connect page and add the ${esc(BRAND.name)} GitHub App, or log in with GitHub again. Syncing then starts again within a few minutes. Your existing scores, approvals and audit log are safe.</p>
</td></tr>
<tr><td style="padding:12px 24px 24px"><a href="${esc(i.connectUrl)}" style="display:inline-block;background:#0060c7;color:#ffffff;text-decoration:none;${font};font-weight:600;font-size:14px;padding:11px 18px;border-radius:6px">Reconnect GitHub</a></td></tr>
</table>
<p style="${font};font-size:11px;line-height:1.5;color:#94a3b8;margin:12px 0 0">You received this because you own ${esc(i.organisation)} on ${esc(BRAND.name)}.</p>
</td></tr></table></body></html>`;
  return { subject: `Action needed: ${one ? "a repository has" : `${i.repositories.length} repositories have`} stopped syncing`, html };
}

/**
 * Tell each owner once when their repositories stop syncing because GitHub access ended, and tell the
 * platform team too, so they can follow up. Called after every background sync round. Never throws.
 */
export async function notifyStoppedSyncs(db: DatabaseSync, o: { now?: number; cfg?: PlatformMailConfig | null; fetch?: typeof fetch } = {}): Promise<{ emailed: number; errors: string[] }> {
  const now = o.now ?? Date.now();
  const at = new Date(now).toISOString();
  const cfg = o.cfg === undefined ? platformMailConfig() : o.cfg;
  const out = { emailed: 0, errors: [] as string[] };
  const byOwner = new Map<number, Row[]>();
  for (const r of db.prepare(`${SELECT} AND p.kind = 'access' ORDER BY lower(r.full_name)`).all() as unknown as Row[]) byOwner.set(r.user_id, [...(byOwner.get(r.user_id) ?? []), r]);
  for (const [ownerId, rows] of byOwner) {
    try {
      if (!rows.some((r) => !r.notified_at)) continue;
      if (rows.some((r) => r.notified_at && now - Date.parse(r.notified_at) < DAY)) continue; // at most one email a day
      if (rows.some((r) => r.attempted_at && now - Date.parse(r.attempted_at) < RETRY_EMAIL_MS)) continue;
      const org = orgState(db, ownerId);
      if (org?.state.readOnly) continue;
      const owner = db.prepare(`SELECT login, name, email FROM users WHERE id = ?`).get(ownerId) as unknown as { login: string; name: string | null; email: string | null };
      const organisation = org?.org.name ?? owner.login;
      const base = publicUrl().replace(/\/+$/, "");
      const mark = (column: "notified_at" | "attempted_at") => rows.forEach((r) => db.prepare(`UPDATE repository_sync_problems SET ${column} = ? WHERE repository_id = ?`).run(at, r.repository_id));
      let how = "They have no email address on file, so please contact them.";
      if (owner.email && cfg) {
        try {
          await sendPlatformMail({ to: owner.email, replyTo: contactConfig().support ?? undefined, ...syncStoppedEmail({ name: owner.name, organisation, repositories: rows.map((r) => r.full_name), connectUrl: `${base}/connect` }) }, { cfg, now });
          out.emailed++;
          how = "They've been emailed.";
          mark("notified_at");
        } catch (e) {
          out.errors.push(`${organisation}: ${e instanceof Error ? e.message : String(e)}`);
          how = "The email to them couldn't be sent, so please contact them.";
          mark("attempted_at");
        }
      } else {
        if (owner.email) how = "Email isn't set up, so please contact them.";
        mark("notified_at");
      }
      await sendAlert(db, { key: `sync-stopped:${ownerId}`, severity: "warning", title: `${organisation} has stopped syncing`, text: `${rows.length} repositor${rows.length === 1 ? "y needs" : "ies need"} the customer to reconnect GitHub. ${how}`, url: `${base}/platform` }, { now, fetch: o.fetch });
    } catch (e) {
      out.errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}
