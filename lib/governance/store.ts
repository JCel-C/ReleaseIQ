import type { DatabaseSync } from "node:sqlite";
import { traceabilityOf } from "../workitems/links";
import { changePipelines, pipelineGateOf } from "../pipelines/store";
import { defaultMethodologyOf, repositoryMethodology } from "../methodology/assign";
import type { Assessment } from "../engine/types";
import { publish } from "../live/bus";
import { audit } from "./audit";
import { evaluatePolicies, POLICY_BY_KEY, resolveSettings, type ApprovalState, type GateResult, type PolicyMode, type PolicySetting } from "./policies";

/**
 * Governance state in the DB: policy settings, approval requests/decisions and the policy gate
 * for each change (open PRs and recent releases). Approvals are tied to an assessment's input
 * hash: when a change is re-assessed, open requests are superseded and re-requested.
 */

export const RECENT_RELEASE_DAYS = 30;

// ------------------------------------------------------------------ policies

export function getPolicySettings(db: DatabaseSync, userId: number): PolicySetting[] {
  const rows = db.prepare(`SELECT key, mode, params FROM policies WHERE user_id = ?`).all(userId) as unknown as { key: string; mode: string; params: string }[];
  return resolveSettings(rows.map((r) => ({ key: r.key, mode: r.mode, params: safeJson(r.params) })));
}

export function savePolicySetting(db: DatabaseSync, userId: number, actor: string, key: string, mode: PolicyMode, params: Record<string, number>): PolicySetting {
  const def = POLICY_BY_KEY.get(key);
  if (!def) throw new Error(`Unknown policy ${key}`);
  const before = getPolicySettings(db, userId).find((s) => s.key === key)!;
  const after = resolveSettings([{ key, mode, params }]).find((s) => s.key === key)!;
  db.prepare(
    `INSERT INTO policies (user_id, key, mode, params, updated_at, updated_by) VALUES (?,?,?,?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)
     ON CONFLICT(user_id, key) DO UPDATE SET mode = excluded.mode, params = excluded.params, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).run(userId, key, after.mode, JSON.stringify(after.params), actor);
  const changes: string[] = [];
  if (before.mode !== after.mode) changes.push(`mode ${before.mode} → ${after.mode}`);
  for (const p of def.params) if (before.params[p.key] !== after.params[p.key]) changes.push(`${p.label.toLowerCase()} ${before.params[p.key]} → ${after.params[p.key]}`);
  if (changes.length) {
    audit(db, { userId, actor, action: "policy.updated", subject: def.name, summary: `${def.name}: ${changes.join(", ")}`, details: { key, before, after } });
    publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: `Policy updated: ${def.name}`, detail: changes.join(", ") });
  }
  return after;
}

// ------------------------------------------------------------------ subjects

export interface Subject {
  type: "release" | "pr";
  repositoryId: number;
  repository: string;
  service: string;
  ref: number; // release id or PR number
  label: string;
  author: string | null;
  href: string;
  at: string;
  open: boolean; // open PR, or a release within RECENT_RELEASE_DAYS
  assessment: Assessment;
}

const safeJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
};

/** Open PRs (and closed PRs that still have history) plus recent releases, with their assessments. */
export function listSubjects(db: DatabaseSync, userId: number, opts: { includeClosed?: boolean; repos?: number[] | null } = {}): Subject[] {
  const prs = db
    .prepare(
      `SELECT p.repository_id, p.number, p.author_login, p.state, p.pr_updated_at, p.content, r.full_name, r.name FROM pr_assessments p JOIN repositories r ON r.id = p.repository_id
       WHERE r.user_id = ? ${opts.includeClosed ? "" : "AND p.state = 'open'"}`,
    )
    .all(userId) as unknown as { repository_id: number; number: number; author_login: string | null; state: string; pr_updated_at: string; content: string; full_name: string; name: string }[];
  const since = new Date(Date.now() - RECENT_RELEASE_DAYS * 86400_000).toISOString();
  const rels = db
    .prepare(
      `SELECT a.repository_id, a.release_id, rl.tag_name, rl.author_login, COALESCE(rl.published_at, rl.created_at) AS at, d.content, r.full_name, r.name
       FROM release_assessments a JOIN releases rl ON rl.id = a.release_id JOIN repositories r ON r.id = a.repository_id JOIN assessment_documents d ON d.assessment_id = a.id
       WHERE r.user_id = ? ${opts.includeClosed ? "" : "AND COALESCE(rl.published_at, rl.created_at) >= ?"}`,
    )
    .all(...(opts.includeClosed ? [userId] : [userId, since])) as unknown as { repository_id: number; release_id: number; tag_name: string; author_login: string | null; at: string; content: string; full_name: string; name: string }[];
  return [
    ...prs.map((p) => ({ type: "pr" as const, repositoryId: p.repository_id, repository: p.full_name, service: p.name, ref: p.number, label: `PR #${p.number}`, author: p.author_login, href: `/releases/pr-${p.repository_id}-${p.number}`, at: p.pr_updated_at, open: p.state === "open", assessment: safeJson(p.content) as Assessment })),
    ...rels.map((r) => ({ type: "release" as const, repositoryId: r.repository_id, repository: r.full_name, service: r.name, ref: r.release_id, label: r.tag_name, author: r.author_login, href: `/releases/live-${r.release_id}`, at: r.at, open: r.at >= since, assessment: safeJson(r.content) as Assessment })),
  ].filter((s) => s.assessment?.inputHash && (!opts.repos || opts.repos.includes(s.repositoryId)));
}

// ------------------------------------------------------------------ approvals

export interface ApprovalRow {
  id: number;
  user_id: number;
  repository_id: number;
  subject_type: "release" | "pr";
  subject_ref: number;
  subject_label: string;
  author_login: string | null;
  input_hash: string;
  role: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "superseded";
  decided_by: string | null;
  decided_at: string | null;
  comment: string | null;
  created_at: string;
}

/**
 * Make sure every open change has an approval request for each required role of its *current*
 * assessment, and supersede open requests that belong to an older assessment or a closed PR.
 * Idempotent; cheap enough to call before rendering governance screens and after every sync.
 */
export function syncApprovals(db: DatabaseSync, userId: number): { requested: number; superseded: number } {
  const subjects = listSubjects(db, userId);
  let requested = 0;
  let superseded = 0;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO approvals (user_id, repository_id, subject_type, subject_ref, subject_label, author_login, input_hash, role, reason) VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  const live = new Set<string>();
  // Roles the repository's methodology always requires (e.g. CAB for every release), on top of the engine's
  const defaultId = defaultMethodologyOf(db, userId);
  const byRepo = new Map<number, { role: string; reason: string }[]>();
  const required = (repositoryId: number) => {
    if (!byRepo.has(repositoryId)) {
      const m = repositoryMethodology(db, userId, repositoryId, defaultId);
      byRepo.set(repositoryId, (m?.requiredApprovals ?? []).map((role) => ({ role, reason: `Required by ${m!.name}${m!.custom ? ` (version ${m!.version})` : ""} for every change.` })));
    }
    return byRepo.get(repositoryId)!;
  };
  for (const s of subjects) {
    live.add(`${s.type}:${s.repositoryId}:${s.ref}`);
    const engineRoles = s.assessment.narrative?.deploymentStrategy?.approvals ?? [];
    const roles = [...engineRoles, ...required(s.repositoryId).filter((x) => !engineRoles.some((e) => e.role === x.role))];
    let created = 0;
    for (const r of roles) created += Number(ins.run(userId, s.repositoryId, s.type, s.ref, s.label, s.author, s.assessment.inputHash, r.role, r.reason).changes);
    // Reopened change: requests closed without a decision become pending again for the same assessment
    created += Number(
      db.prepare(`UPDATE approvals SET status = 'pending', comment = NULL WHERE user_id = ? AND repository_id = ? AND subject_type = ? AND subject_ref = ? AND input_hash = ? AND status = 'superseded' AND decided_at IS NULL`).run(userId, s.repositoryId, s.type, s.ref, s.assessment.inputHash).changes,
    );
    const old = db
      .prepare(`UPDATE approvals SET status = 'superseded', comment = COALESCE(comment, 'Superseded: the change was re-assessed') WHERE user_id = ? AND repository_id = ? AND subject_type = ? AND subject_ref = ? AND input_hash <> ? AND status = 'pending'`)
      .run(userId, s.repositoryId, s.type, s.ref, s.assessment.inputHash);
    superseded += Number(old.changes);
    if (created) {
      requested += created;
      audit(db, {
        userId,
        actor: "system",
        action: "approval.requested",
        repositoryId: s.repositoryId,
        subject: `${s.repository} ${s.label}`,
        summary: `${created} approval${created === 1 ? "" : "s"} requested: ${roles.map((r) => r.role).join(", ")}${old.changes ? ` (${old.changes} earlier request${old.changes === 1 ? "" : "s"} superseded after re-assessment)` : ""}`,
        details: { inputHash: s.assessment.inputHash, roles: roles.map((r) => r.role), risk: s.assessment.risk.score, decision: s.assessment.recommendation.decision },
      });
    }
  }
  // Pending requests for changes that are no longer open (merged/closed PRs, old releases)
  const pending = db.prepare(`SELECT DISTINCT repository_id, subject_type, subject_ref FROM approvals WHERE user_id = ? AND status = 'pending'`).all(userId) as unknown as { repository_id: number; subject_type: string; subject_ref: number }[];
  for (const p of pending) {
    if (live.has(`${p.subject_type}:${p.repository_id}:${p.subject_ref}`)) continue;
    superseded += Number(
      db.prepare(`UPDATE approvals SET status = 'superseded', comment = COALESCE(comment, 'Closed before a decision was made') WHERE user_id = ? AND repository_id = ? AND subject_type = ? AND subject_ref = ? AND status = 'pending'`).run(userId, p.repository_id, p.subject_type, p.subject_ref).changes,
    );
  }
  return { requested, superseded };
}

export function approvalsForSubject(db: DatabaseSync, userId: number, type: "release" | "pr", repositoryId: number, ref: number): ApprovalRow[] {
  return db.prepare(`SELECT * FROM approvals WHERE user_id = ? AND subject_type = ? AND repository_id = ? AND subject_ref = ? ORDER BY created_at DESC, id`).all(userId, type, repositoryId, ref) as unknown as ApprovalRow[];
}

export const currentApprovals = (rows: ApprovalRow[], inputHash: string): ApprovalState[] =>
  rows.filter((r) => r.input_hash === inputHash && r.status !== "superseded").map((r) => ({ role: r.role, status: r.status as ApprovalState["status"], decidedBy: r.decided_by }));

export class GovernanceError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/**
 * Record a decision. With `opts.roles` (a team member's roles, lib/team.ts), only someone who
 * holds the requested role may decide it.
 */
export function decideApproval(db: DatabaseSync, userId: number, actor: string, id: number, decision: "approved" | "rejected", comment: string | null, opts: { roles?: string[] } = {}): ApprovalRow {
  const row = db.prepare(`SELECT a.*, r.full_name FROM approvals a JOIN repositories r ON r.id = a.repository_id WHERE a.id = ? AND a.user_id = ?`).get(id, userId) as unknown as (ApprovalRow & { full_name: string }) | undefined;
  if (!row) throw new GovernanceError("Approval not found", 404);
  if (opts.roles && !opts.roles.includes(row.role)) throw new GovernanceError(`Only someone with the ${row.role} role can decide this. Ask a workspace admin to give you the role, or ask whoever holds it.`, 403);
  if (row.status !== "pending") throw new GovernanceError(`This request is already ${row.status}`, 409);
  if (decision === "rejected" && !comment?.trim()) throw new GovernanceError("A reason is required to reject");
  const text = comment?.trim().slice(0, 2000) || null;
  db.prepare(`UPDATE approvals SET status = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), comment = ? WHERE id = ?`).run(decision, actor, text, id);
  const self = row.author_login && row.author_login.toLowerCase() === actor.toLowerCase();
  audit(db, {
    userId,
    actor,
    action: `approval.${decision}`,
    repositoryId: row.repository_id,
    subject: `${row.full_name} ${row.subject_label}`,
    summary: `${decision === "approved" ? "Approved" : "Rejected"} as ${row.role}${text ? `: "${text}"` : ""}${self ? " (self-approval: author approved own change)" : ""}`,
    details: { approvalId: id, role: row.role, inputHash: row.input_hash, selfApproval: Boolean(self) },
  });
  publish({
    userId,
    repositoryId: row.repository_id,
    repository: row.full_name,
    type: "governance.changed",
    title: `${row.subject_label} ${decision} by ${actor} (${row.role})`,
    detail: text ?? row.full_name,
    href: row.subject_type === "pr" ? `/releases/pr-${row.repository_id}-${row.subject_ref}` : `/releases/live-${row.subject_ref}`,
  });
  return db.prepare(`SELECT * FROM approvals WHERE id = ?`).get(id) as unknown as ApprovalRow;
}

// ------------------------------------------------------------------ gates

export interface SubjectGovernance {
  approvals: ApprovalRow[];
  current: ApprovalState[];
  /** Pull requests referencing a work item (Jira / Azure Boards). */
  traceability: { linked: number; total: number };
  /** Latest CI/CD run per pipeline for the change's commits. */
  pipelines: { runs: number; passed: number; failed: number; running: number };
  gate: GateResult;
}

export function governanceFor(db: DatabaseSync, userId: number, s: Pick<Subject, "type" | "repositoryId" | "ref" | "author" | "assessment">, settings = getPolicySettings(db, userId)): SubjectGovernance {
  const approvals = approvalsForSubject(db, userId, s.type, s.repositoryId, s.ref);
  const current = currentApprovals(approvals, s.assessment.inputHash);
  const traceability = traceabilityOf(db, userId, s);
  const pipelines = pipelineGateOf(changePipelines(db, userId, s));
  return { approvals, current, traceability, pipelines, gate: evaluatePolicies({ assessment: s.assessment, kind: s.type, author: s.author, approvals: current, traceability, pipelines }, settings) };
}

export interface GovernanceSummary {
  pendingApprovals: number;
  /** Pending approvals for the given roles (the viewer's), when roles were passed. */
  pendingForMe: number;
  openChanges: number;
  gates: { Compliant: number; "Needs action": number; Blocked: number };
  byKey: Record<string, GateResult["status"]>;
  violations: Record<string, { blocked: number; warning: number; action: number }>;
}

/** Gate for every open change, plus counts: feeds the sidebar badge, dashboard and Policies page. */
export function governanceSummary(db: DatabaseSync, userId: number, roles?: string[], repos?: number[] | null): GovernanceSummary {
  syncApprovals(db, userId);
  const settings = getPolicySettings(db, userId);
  const subjects = listSubjects(db, userId, { repos });
  const gates = { Compliant: 0, "Needs action": 0, Blocked: 0 };
  const byKey: Record<string, GateResult["status"]> = {};
  const violations: GovernanceSummary["violations"] = {};
  for (const s of subjects) {
    const g = governanceFor(db, userId, s, settings).gate;
    gates[g.status]++;
    byKey[s.type === "pr" ? `p${s.repositoryId}-${s.ref}` : `r${s.ref}`] = g.status;
    for (const r of g.results) {
      if (r.outcome !== "blocked" && r.outcome !== "warning" && r.outcome !== "action") continue;
      const v = (violations[r.key] ??= { blocked: 0, warning: 0, action: 0 });
      v[r.outcome === "blocked" ? "blocked" : r.outcome === "warning" ? "warning" : "action"]++;
    }
  }
  const inRepos = repos ? ` AND repository_id IN (${repos.map(() => "?").join(",") || "NULL"})` : "";
  const byRole = db.prepare(`SELECT role, COUNT(*) AS n FROM approvals WHERE user_id = ? AND status = 'pending'${inRepos} GROUP BY role`).all(userId, ...(repos ?? [])) as unknown as { role: string; n: number }[];
  const pending = byRole.reduce((s, r) => s + r.n, 0);
  const pendingForMe = roles ? byRole.filter((r) => roles.includes(r.role)).reduce((s, r) => s + r.n, 0) : pending;
  return { pendingApprovals: pending, pendingForMe, openChanges: subjects.length, gates, byKey, violations };
}

/** Governance block for Assessment Delivery documents (CAB packet, evidence pack…). */
export function deliveryGovernance(db: DatabaseSync, userId: number, s: Pick<Subject, "type" | "repositoryId" | "ref" | "author" | "assessment">) {
  syncApprovals(db, userId);
  const g = governanceFor(db, userId, s);
  const current = g.approvals.filter((r) => r.input_hash === s.assessment.inputHash && r.status !== "superseded");
  const stored = (db.prepare(`SELECT COUNT(*) AS n FROM policies WHERE user_id = ?`).get(userId) as unknown as { n: number }).n;
  return {
    gate: g.gate,
    approvals: current.map((r) => ({ role: r.role, reason: r.reason, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, comment: r.comment })),
    policySource: stored ? ("organisation" as const) : ("default" as const),
  };
}
