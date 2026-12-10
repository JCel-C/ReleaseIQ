import type { DatabaseSync } from "node:sqlite";
import { analyze } from "./ai";
import { releases as demoReleases } from "./data";
import { governanceFor, listSubjects, syncApprovals } from "./governance/store";

/**
 * Notifications for the bell in the top bar.
 *
 * Nothing is stored per notification: the feed is derived from what Release Steward already keeps
 * (pending approvals, policy gates, sync runs, assessments and the audit log), so it can't drift
 * from the screens. The only stored state is how far the user has read (notification_reads).
 */

export type Tone = "danger" | "warning" | "info" | "success";

export interface Notification {
  id: string;
  tone: Tone;
  icon: "users" | "block" | "alert" | "zap" | "rocket" | "check" | "xCircle" | "shield" | "git" | "refresh";
  title: string;
  detail?: string;
  at: string; // ISO
  href?: string;
  unread: boolean;
}

export interface NotificationFeed {
  mode: "live" | "demo";
  /** Things that are waiting on someone right now. They stay listed until resolved. */
  attention: Notification[];
  /** What happened recently, newest first. */
  activity: Notification[];
  unread: number;
  lastReadAt: string | null;
}

export const ACTIVITY_DAYS = 14;
const MAX_ACTIVITY = 30;

/** SQLite's datetime('now') has no "T"/"Z"; make every timestamp comparable ISO-8601 UTC. */
export function toIso(s: string): string {
  if (!s) return s;
  const t = s.includes("T") ? s : s.replace(" ", "T");
  return /Z$|[+-]\d\d:?\d\d$/.test(t) ? new Date(t).toISOString() : new Date(`${t}Z`).toISOString();
}

const levelTone = (level: string): Tone => (level === "Critical" || level === "High" ? "danger" : level === "Medium" ? "warning" : "info");

export function lastReadAt(db: DatabaseSync, userId: number): string | null {
  const row = db.prepare(`SELECT last_read_at FROM notification_reads WHERE user_id = ?`).get(userId) as unknown as { last_read_at: string } | undefined;
  return row?.last_read_at ?? null;
}

export function markAllRead(db: DatabaseSync, userId: number, at = new Date()): string {
  const iso = at.toISOString();
  db.prepare(`INSERT INTO notification_reads (user_id, last_read_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET last_read_at = excluded.last_read_at`).run(userId, iso);
  return iso;
}

/**
 * `userId` is the workspace. With a team (lib/team.ts), pass the person reading (`readerId`,
 * whose read point is used) and their roles: only approvals they can decide are listed as
 * needing their attention.
 */
export function notificationsFor(db: DatabaseSync, userId: number, now = new Date(), opts: { readerId?: number; roles?: string[] } = {}): NotificationFeed {
  const readAt = lastReadAt(db, opts.readerId ?? userId);
  const isUnread = (at: string) => !readAt || at > readAt;
  const since = new Date(now.getTime() - ACTIVITY_DAYS * 86400_000).toISOString();

  // ------------------------------------------------------------ needs attention
  syncApprovals(db, userId);
  const attention: Omit<Notification, "unread">[] = [];

  const pending = db
    .prepare(
      `SELECT a.subject_type, a.subject_ref, a.repository_id, a.subject_label, a.role, a.created_at, r.full_name
       FROM approvals a JOIN repositories r ON r.id = a.repository_id
       WHERE a.user_id = ? AND a.status = 'pending' ORDER BY a.created_at`,
    )
    .all(userId) as unknown as { subject_type: string; subject_ref: number; repository_id: number; subject_label: string; role: string; created_at: string; full_name: string }[];
  const bySubject = new Map<string, typeof pending>();
  for (const p of pending) {
    const k = `${p.subject_type}:${p.repository_id}:${p.subject_ref}`;
    (bySubject.get(k) ?? bySubject.set(k, []).get(k)!).push(p);
  }
  for (const [k, all] of bySubject) {
    const rows = opts.roles ? all.filter((r) => opts.roles!.includes(r.role)) : all;
    if (!rows.length) continue;
    const p = rows[0];
    const roles = rows.map((r) => r.role);
    attention.push({
      id: `approval:${k}`,
      tone: "warning",
      icon: "users",
      title: `${p.full_name} ${p.subject_label} is waiting for ${opts.roles ? "your approval" : "approval"}`,
      detail: opts.roles ? `As ${roles.join(", ")}` : `${roles.length === 1 ? "Needed" : `${roles.length} needed`}: ${roles.join(", ")}`,
      at: toIso(rows.reduce((m, r) => (r.created_at > m ? r.created_at : m), p.created_at)),
      href: p.subject_type === "pr" ? `/releases/pr-${p.repository_id}-${p.subject_ref}` : `/releases/live-${p.subject_ref}`,
    });
  }

  for (const s of listSubjects(db, userId)) {
    const gate = governanceFor(db, userId, s).gate;
    if (gate.status !== "Blocked") continue;
    attention.push({ id: `blocked:${s.type}:${s.repositoryId}:${s.ref}`, tone: "danger", icon: "block", title: `${s.repository} ${s.label} is blocked by policy`, detail: gate.summary, at: toIso(s.at), href: s.href });
  }

  const failed = db
    .prepare(
      `SELECT r.id, r.full_name, s.error, COALESCE(s.finished_at, s.started_at) AS at FROM repositories r
       JOIN sync_runs s ON s.id = (SELECT id FROM sync_runs WHERE repository_id = r.id ORDER BY id DESC LIMIT 1)
       WHERE r.user_id = ? AND s.status = 'failed'`,
    )
    .all(userId) as unknown as { id: number; full_name: string; error: string | null; at: string }[];
  for (const f of failed) attention.push({ id: `syncfail:${f.id}`, tone: "danger", icon: "alert", title: `Sync is failing for ${f.full_name}`, detail: f.error ?? "The last import from GitHub failed.", at: toIso(f.at), href: "/connect" });

  // ------------------------------------------------------------ recent activity
  const activity: Omit<Notification, "unread">[] = [];

  const prs = db
    .prepare(
      `SELECT p.repository_id, p.number, p.title, p.risk_score, p.risk_level, p.decision, p.state, p.assessed_at, r.full_name
       FROM pr_assessments p JOIN repositories r ON r.id = p.repository_id WHERE r.user_id = ? AND p.assessed_at >= ? ORDER BY p.assessed_at DESC LIMIT 50`,
    )
    .all(userId, since) as unknown as { repository_id: number; number: number; title: string; risk_score: number; risk_level: string; decision: string; state: string; assessed_at: string; full_name: string }[];
  for (const p of prs)
    activity.push({ id: `pr:${p.repository_id}:${p.number}:${p.assessed_at}`, tone: levelTone(p.risk_level), icon: "git", title: `PR #${p.number} scored ${p.risk_score}/100 (${p.risk_level})`, detail: `${p.full_name} · ${p.title} · ${p.decision}`, at: toIso(p.assessed_at), href: `/releases/pr-${p.repository_id}-${p.number}` });

  const rels = db
    .prepare(
      `SELECT a.release_id, a.risk_score, a.risk_level, a.recommendation, a.assessed_at, rl.tag_name, r.full_name
       FROM release_assessments a JOIN releases rl ON rl.id = a.release_id JOIN repositories r ON r.id = a.repository_id
       WHERE r.user_id = ? ORDER BY a.assessed_at DESC LIMIT 50`,
    )
    .all(userId) as unknown as { release_id: number; risk_score: number; risk_level: string; recommendation: string; assessed_at: string; tag_name: string; full_name: string }[];
  for (const r of rels) {
    const at = toIso(r.assessed_at);
    if (at < since) continue;
    activity.push({ id: `release:${r.release_id}:${at}`, tone: levelTone(r.risk_level), icon: "rocket", title: `${r.tag_name} scored ${r.risk_score}/100 (${r.risk_level})`, detail: `${r.full_name} · ${r.recommendation}`, at, href: `/releases/live-${r.release_id}` });
  }

  const events = db
    .prepare(`SELECT id, at, actor, action, subject, summary, details FROM audit_events WHERE user_id = ? AND at >= ? AND (action LIKE 'approval.%' OR action IN ('policy.updated','sync.failed','repository.connected','repository.disconnected')) ORDER BY id DESC LIMIT 60`)
    .all(userId, since) as unknown as { id: number; at: string; actor: string; action: string; subject: string | null; summary: string; details: string }[];
  for (const e of events) {
    if (e.action === "approval.requested") continue; // shown under "needs attention" while open
    const base = { id: `audit:${e.id}`, at: toIso(e.at), detail: e.summary };
    if (e.action === "approval.approved") activity.push({ ...base, tone: "success", icon: "check", title: `${e.actor} approved ${e.subject ?? "a change"}`, href: "/approvals" });
    else if (e.action === "approval.rejected") activity.push({ ...base, tone: "danger", icon: "xCircle", title: `${e.actor} rejected ${e.subject ?? "a change"}`, href: "/approvals" });
    else if (e.action === "policy.updated") activity.push({ ...base, tone: "info", icon: "shield", title: `${e.actor} changed a policy`, href: "/policies" });
    else if (e.action === "sync.failed") activity.push({ ...base, tone: "danger", icon: "alert", title: `Sync failed${e.subject ? ` for ${e.subject}` : ""}`, href: "/connect" });
    else if (e.action === "repository.connected") activity.push({ ...base, tone: "info", icon: "git", title: `${e.subject ?? "A repository"} connected`, href: "/services" });
    else if (e.action === "repository.disconnected") activity.push({ ...base, tone: "info", icon: "git", title: `${e.subject ?? "A repository"} disconnected`, href: "/services" });
  }

  activity.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  attention.sort((a, b) => (a.tone === b.tone ? (a.at < b.at ? 1 : -1) : a.tone === "danger" ? -1 : 1));
  const att = attention.map((n) => ({ ...n, unread: isUnread(n.at) }));
  const act = activity.slice(0, MAX_ACTIVITY).map((n) => ({ ...n, unread: isUnread(n.at) }));
  return { mode: "live", attention: att, activity: act, unread: [...att, ...act].filter((n) => n.unread).length, lastReadAt: readAt };
}

/** Contoso Bank sample feed for users without a connected repository. Read state is kept in the browser. */
export function demoNotifications(now = new Date()): NotificationFeed {
  const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  const attention: Notification[] = [];
  const activity: Notification[] = [];
  demoReleases.forEach((r, i) => {
    const a = analyze(r);
    const name = `${r.name} ${r.version}`;
    const href = `/releases/${r.id}`;
    if (r.status === "Blocked") attention.push({ id: `demo-blocked-${r.id}`, tone: "danger", icon: "block", title: `${name} is blocked by policy`, detail: r.policyChecks.filter((c) => c.status === "fail").map((c) => c.name).join(", ") || a.headline, at: ago(2 + i), href, unread: true });
    const waiting = r.approvals.filter((p) => p.status === "pending");
    if (waiting.length && (r.status === "Pending approval" || r.status === "In review"))
      attention.push({ id: `demo-approval-${r.id}`, tone: "warning", icon: "users", title: `${name} is waiting for approval`, detail: `Needed: ${waiting.map((p) => p.team).join(", ")}`, at: ago(3 + i), href, unread: true });
    activity.push({ id: `demo-scored-${r.id}`, tone: levelTone(a.risk.level), icon: "rocket", title: `${name} scored ${a.risk.score}/100 (${a.risk.level})`, detail: `${r.service} · ${a.recommendation}`, at: ago(5 + i * 4), href, unread: i < 3 });
    if (r.status === "Rolled back") activity.push({ id: `demo-rollback-${r.id}`, tone: "danger", icon: "alert", title: `${name} was rolled back`, detail: r.summary, at: ago(30 + i), href, unread: false });
  });
  activity.sort((a, b) => (a.at < b.at ? 1 : -1));
  return { mode: "demo", attention, activity, unread: [...attention, ...activity].filter((n) => n.unread).length, lastReadAt: null };
}
