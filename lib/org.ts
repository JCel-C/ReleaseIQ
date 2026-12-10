import type { DatabaseSync } from "node:sqlite";
import { audit } from "./governance/audit";
import { publish } from "./live/bus";

/**
 * Organisations: the customers of a hosted Release Steward. Each organisation is one workspace (all its
 * data is stored under the owner's user id, so every existing query is already isolated per
 * organisation). The organisation adds a name, a plan with limits, a trial, and a status the
 * platform admins control.
 */

export type PlanId = "trial" | "team" | "business" | "enterprise";

export interface Plan {
  id: PlanId;
  name: string;
  repositories: number | null; // null = unlimited
  members: number | null;
  /** Your own delivery methodologies (lib/methodology/custom.ts); null = unlimited. */
  methodologies: number | null;
  summary: string;
}

export const TRIAL_DAYS = 14;

export const PLANS: Plan[] = [
  { id: "trial", name: "Free trial", repositories: 3, members: 5, methodologies: 1, summary: `${TRIAL_DAYS} days, everything included, up to 3 repositories and 5 people.` },
  { id: "team", name: "Team", repositories: 10, members: 25, methodologies: 3, summary: "For one product team: up to 10 repositories and 25 people." },
  { id: "business", name: "Business", repositories: 50, members: 200, methodologies: 20, summary: "For a business unit: up to 50 repositories and 200 people." },
  { id: "enterprise", name: "Enterprise", repositories: null, members: null, methodologies: null, summary: "Unlimited repositories and people, with onboarding and support." },
];
export const PLAN_BY_ID = new Map(PLANS.map((p) => [p.id, p]));

export interface Organization {
  id: number;
  ownerUserId: number;
  name: string;
  slug: string;
  plan: PlanId;
  status: "active" | "suspended";
  trialEndsAt: string | null;
  requestedPlan: PlanId | null;
  requestedBy: string | null;
  requestedAt: string | null;
  createdAt: string;
}

export interface Usage {
  repositories: number;
  members: number; // including the owner
}

export interface OrgState {
  plan: Plan;
  usage: Usage;
  trialDaysLeft: number | null;
  trialEnded: boolean;
  suspended: boolean;
  /** The paid subscription ended or went unpaid (Stripe). */
  billingLapsed: boolean;
  /** The last payment failed; Stripe is retrying (still usable). */
  paymentIssue: boolean;
  /** When the organisation will be deleted (lib/privacy), if that is scheduled. */
  deletionScheduledFor: string | null;
  /** No changes allowed: trial over, subscription lapsed, deletion scheduled, or suspended. Reading stays possible. */
  readOnly: boolean;
  reason: string | null;
  canAddRepositories: number | null; // how many more; null = unlimited
  canAddMembers: number | null;
}

export class OrgError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

interface Row {
  id: number;
  owner_user_id: number;
  name: string;
  slug: string;
  plan: PlanId;
  status: "active" | "suspended";
  trial_ends_at: string | null;
  requested_plan: PlanId | null;
  requested_by: string | null;
  requested_at: string | null;
  created_at: string;
}

const toOrg = (r: Row): Organization => ({ id: r.id, ownerUserId: r.owner_user_id, name: r.name, slug: r.slug, plan: r.plan, status: r.status, trialEndsAt: r.trial_ends_at, requestedPlan: r.requested_plan, requestedBy: r.requested_by, requestedAt: r.requested_at, createdAt: r.created_at });

export function orgOf(db: DatabaseSync, ownerId: number): Organization | null {
  const r = db.prepare(`SELECT * FROM organizations WHERE owner_user_id = ?`).get(ownerId) as unknown as Row | undefined;
  return r ? toOrg(r) : null;
}

export function usageOf(db: DatabaseSync, ownerId: number): Usage {
  const repos = (db.prepare(`SELECT COUNT(*) AS n FROM repositories WHERE user_id = ?`).get(ownerId) as unknown as { n: number }).n;
  const owner = db.prepare(`SELECT login FROM users WHERE id = ?`).get(ownerId) as unknown as { login: string } | undefined;
  const members = (db.prepare(`SELECT COUNT(*) AS n FROM team_members WHERE owner_user_id = ? AND login <> ? COLLATE NOCASE`).get(ownerId, owner?.login ?? "") as unknown as { n: number }).n;
  return { repositories: repos, members: members + 1 };
}

/** Pure: what the organisation may do now. */
/** What Stripe says about the subscription (lib/billing), as far as the plan state cares. */
export interface BillingSnapshot {
  status: string | null;
  plan: string | null;
}
const LAPSED = new Set(["unpaid", "canceled", "incomplete_expired"]);

export function billingSnapshot(db: DatabaseSync, orgId: number): BillingSnapshot | null {
  const r = db.prepare(`SELECT status, plan FROM org_billing WHERE org_id = ?`).get(orgId) as unknown as BillingSnapshot | undefined;
  return r ?? null;
}

/** When a pending deletion will happen (lib/privacy), or null. */
export function deletionScheduledFor(db: DatabaseSync, ownerId: number): string | null {
  const r = db.prepare(`SELECT delete_after FROM org_deletions WHERE owner_user_id = ? AND cancelled_at IS NULL AND completed_at IS NULL ORDER BY id DESC LIMIT 1`).get(ownerId) as unknown as { delete_after: string } | undefined;
  return r?.delete_after ?? null;
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function stateOf(org: Organization, usage: Usage, now: Date, billing: BillingSnapshot | null = null, deletionAt: string | null = null): OrgState {
  const plan = PLAN_BY_ID.get(org.plan) ?? PLANS[0];
  const msLeft = org.plan === "trial" && org.trialEndsAt ? Date.parse(org.trialEndsAt) - now.getTime() : null;
  const trialDaysLeft = msLeft === null ? null : Math.max(0, Math.ceil(msLeft / 86400_000));
  const trialEnded = msLeft !== null && msLeft <= 0;
  const suspended = org.status === "suspended";
  // Lapsed only while the plan is still the one the subscription paid for (a plan Release Steward set by hand wins).
  const billingLapsed = Boolean(billing?.status && LAPSED.has(billing.status) && billing.plan === org.plan);
  const paymentIssue = billing?.status === "past_due" && billing.plan === org.plan;
  const left = (limit: number | null, used: number) => (limit === null ? null : Math.max(0, limit - used));
  return {
    plan,
    usage,
    trialDaysLeft,
    trialEnded,
    suspended,
    billingLapsed,
    paymentIssue,
    deletionScheduledFor: deletionAt,
    readOnly: trialEnded || suspended || billingLapsed || Boolean(deletionAt),
    reason: deletionAt
      ? `This organisation and all its data will be deleted on ${longDate(deletionAt)}. Download your data from the Organisation page; an admin can cancel the deletion until then.`
      : suspended
      ? "This organisation is suspended. Contact Release Steward to reactivate it."
      : billingLapsed
        ? "Your subscription has ended or a payment is overdue. Choose a plan or update your payment details to keep making changes; your data is kept."
        : trialEnded
          ? "Your free trial has ended. Choose a plan to keep making changes; your data is kept."
          : null,
    canAddRepositories: left(plan.repositories, usage.repositories),
    canAddMembers: left(plan.members, usage.members),
  };
}

export function orgState(db: DatabaseSync, ownerId: number, now = new Date()): { org: Organization; state: OrgState } | null {
  const org = orgOf(db, ownerId);
  return org ? { org, state: stateOf(org, usageOf(db, ownerId), now, billingSnapshot(db, org.id), deletionScheduledFor(db, ownerId)) } : null;
}

const slugify = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 40) || "org";
function uniqueSlug(db: DatabaseSync, name: string): string {
  const base = slugify(name);
  for (let i = 1; ; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!db.prepare(`SELECT 1 FROM organizations WHERE slug = ?`).get(s)) return s;
  }
}
const cleanName = (raw: unknown) => {
  const n = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (n.length < 2 || n.length > 80) throw new OrgError("Enter your organisation's name (2 to 80 characters)");
  return n;
};
const changed = (ownerId: number, title: string) => publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title, href: "/organisation" });

/** Self-service sign-up: the signed-in person creates their organisation and starts a free trial. */
export function createOrg(db: DatabaseSync, ownerId: number, actor: string, input: { name?: unknown }, now = new Date()): Organization {
  if (orgOf(db, ownerId)) throw new OrgError("You already have an organisation", 409);
  if (db.prepare(`SELECT 1 FROM team_members t JOIN users u ON u.id = ? WHERE t.owner_user_id <> ? AND (t.user_id = u.id OR (t.login = u.login AND t.login NOT LIKE '%@%'))`).get(ownerId, ownerId))
    throw new OrgError("You're already a member of an organisation on Release Steward", 409);
  const name = cleanName(input.name);
  const trialEnds = new Date(now.getTime() + TRIAL_DAYS * 86400_000).toISOString();
  db.prepare(`INSERT INTO organizations (owner_user_id, name, slug, plan, trial_ends_at) VALUES (?, ?, ?, 'trial', ?)`).run(ownerId, name, uniqueSlug(db, name), trialEnds);
  audit(db, { userId: ownerId, actor, action: "organisation.created", subject: name, summary: `Created the organisation ${name} with a ${TRIAL_DAYS}-day free trial`, details: { trialEndsAt: trialEnds } });
  changed(ownerId, `${name} created`);
  return orgOf(db, ownerId)!;
}

/** Workspaces from before organisations existed: give them one, named after the owner. */
export function ensureOrg(db: DatabaseSync, ownerId: number, now = new Date()): Organization | null {
  const existing = orgOf(db, ownerId);
  if (existing) return existing;
  if (!db.prepare(`SELECT 1 FROM repositories WHERE user_id = ? LIMIT 1`).get(ownerId)) return null;
  const u = db.prepare(`SELECT login, name FROM users WHERE id = ?`).get(ownerId) as unknown as { login: string; name: string | null } | undefined;
  const name = (u?.name || u?.login || "My organisation").slice(0, 80);
  const trialEnds = new Date(now.getTime() + TRIAL_DAYS * 86400_000).toISOString();
  db.prepare(`INSERT INTO organizations (owner_user_id, name, slug, plan, trial_ends_at) VALUES (?, ?, ?, 'trial', ?) ON CONFLICT(owner_user_id) DO NOTHING`).run(ownerId, name, uniqueSlug(db, name), trialEnds);
  audit(db, { userId: ownerId, actor: "system", action: "organisation.created", subject: name, summary: `Organisation ${name} set up for an existing workspace, with a ${TRIAL_DAYS}-day free trial`, details: { trialEndsAt: trialEnds } });
  return orgOf(db, ownerId);
}

export function renameOrg(db: DatabaseSync, ownerId: number, actor: string, rawName: unknown): Organization {
  const org = orgOf(db, ownerId);
  if (!org) throw new OrgError("Organisation not found", 404);
  const name = cleanName(rawName);
  db.prepare(`UPDATE organizations SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(name, org.id);
  audit(db, { userId: ownerId, actor, action: "organisation.renamed", subject: name, summary: `Renamed the organisation from ${org.name} to ${name}` });
  changed(ownerId, `Organisation renamed to ${name}`);
  return orgOf(db, ownerId)!;
}

export function requestPlan(db: DatabaseSync, ownerId: number, actor: string, plan: unknown): Organization {
  const org = orgOf(db, ownerId);
  if (!org) throw new OrgError("Organisation not found", 404);
  if (plan !== "team" && plan !== "business" && plan !== "enterprise") throw new OrgError("Choose Team, Business or Enterprise");
  db.prepare(`UPDATE organizations SET requested_plan = ?, requested_by = ?, requested_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(plan, actor, org.id);
  audit(db, { userId: ownerId, actor, action: "organisation.plan_requested", subject: org.name, summary: `Requested the ${PLAN_BY_ID.get(plan)!.name} plan`, details: { plan } });
  changed(ownerId, `${PLAN_BY_ID.get(plan)!.name} plan requested`);
  return orgOf(db, ownerId)!;
}

// ------------------------------------------------------------------ limits

export function assertCanChange(db: DatabaseSync, ownerId: number, now = new Date()): void {
  const s = orgState(db, ownerId, now);
  if (s?.state.readOnly) throw new OrgError(s.state.reason!, 402);
}

export function assertCanAddRepositories(db: DatabaseSync, ownerId: number, count: number, now = new Date()): void {
  const s = orgState(db, ownerId, now);
  if (!s) return;
  if (s.state.readOnly) throw new OrgError(s.state.reason!, 402);
  const left = s.state.canAddRepositories;
  if (left !== null && count > left) throw new OrgError(`The ${s.state.plan.name} plan allows ${s.state.plan.repositories} repositories and you have ${s.state.usage.repositories}. ${left ? `You can connect ${left} more, or ` : ""}Request a bigger plan on the Organisation page.`, 402);
}

export function assertCanAddMember(db: DatabaseSync, ownerId: number, now = new Date()): void {
  const s = orgState(db, ownerId, now);
  if (!s) return;
  if (s.state.readOnly) throw new OrgError(s.state.reason!, 402);
  if (s.state.canAddMembers === 0) throw new OrgError(`The ${s.state.plan.name} plan allows ${s.state.plan.members} people and your team is full. Request a bigger plan on the Organisation page.`, 402);
}

// ------------------------------------------------------------------ platform admins

/** GitHub usernames (or Microsoft emails) in PLATFORM_ADMINS run the hosted platform. */
export function isPlatformAdmin(login: string | null | undefined): boolean {
  if (!login) return false;
  return (process.env.PLATFORM_ADMINS ?? "").split(/[\s,]+/).filter(Boolean).some((a) => a.toLowerCase() === login.toLowerCase());
}

export interface OrgSummary extends Organization {
  ownerLogin: string;
  usage: Usage;
  state: OrgState;
  lastActivityAt: string | null;
}

export function listOrgs(db: DatabaseSync, now = new Date()): OrgSummary[] {
  const rows = db.prepare(`SELECT o.*, u.login AS owner_login FROM organizations o JOIN users u ON u.id = o.owner_user_id ORDER BY o.created_at DESC`).all() as unknown as (Row & { owner_login: string })[];
  return rows.map((r) => {
    const org = toOrg(r);
    const usage = usageOf(db, r.owner_user_id);
    const last = (db.prepare(`SELECT MAX(at) AS t FROM audit_events WHERE user_id = ?`).get(r.owner_user_id) as unknown as { t: string | null } | undefined)?.t ?? null;
    return { ...org, ownerLogin: r.owner_login, usage, state: stateOf(org, usage, now, billingSnapshot(db, org.id), deletionScheduledFor(db, r.owner_user_id)), lastActivityAt: last };
  });
}

export function platformUpdate(db: DatabaseSync, orgId: number, actor: string, input: { plan?: unknown; status?: unknown; extendTrialDays?: unknown }, now = new Date()): Organization {
  const r = db.prepare(`SELECT * FROM organizations WHERE id = ?`).get(orgId) as unknown as Row | undefined;
  if (!r) throw new OrgError("Organisation not found", 404);
  const parts: string[] = [];
  if (input.plan !== undefined) {
    if (!PLAN_BY_ID.has(input.plan as PlanId)) throw new OrgError("Unknown plan");
    const plan = input.plan as PlanId;
    const trialEnds = plan === "trial" ? (r.trial_ends_at && Date.parse(r.trial_ends_at) > now.getTime() ? r.trial_ends_at : new Date(now.getTime() + TRIAL_DAYS * 86400_000).toISOString()) : r.trial_ends_at;
    db.prepare(`UPDATE organizations SET plan = ?, trial_ends_at = ?, requested_plan = CASE WHEN requested_plan = ? THEN NULL ELSE requested_plan END WHERE id = ?`).run(plan, trialEnds, plan, orgId);
    // A plan set by hand (e.g. invoiced) is no longer governed by a Stripe subscription
    db.prepare(`UPDATE org_billing SET status = 'manual', updated_at = ? WHERE org_id = ? AND status IN ('unpaid','canceled','incomplete_expired','past_due')`).run(now.toISOString(), orgId);
    parts.push(`plan set to ${PLAN_BY_ID.get(plan)!.name}`);
  }
  if (input.extendTrialDays !== undefined) {
    const days = Number(input.extendTrialDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new OrgError("Extend by 1 to 365 days");
    const from = Math.max(now.getTime(), r.trial_ends_at ? Date.parse(r.trial_ends_at) : 0);
    const until = new Date(from + days * 86400_000).toISOString();
    db.prepare(`UPDATE organizations SET trial_ends_at = ? WHERE id = ?`).run(until, orgId);
    parts.push(`trial extended by ${days} days to ${until.slice(0, 10)}`);
  }
  if (input.status !== undefined) {
    if (input.status !== "active" && input.status !== "suspended") throw new OrgError("Status must be active or suspended");
    db.prepare(`UPDATE organizations SET status = ? WHERE id = ?`).run(input.status, orgId);
    parts.push(input.status === "suspended" ? "suspended" : "reactivated");
  }
  if (!parts.length) throw new OrgError("Nothing to change");
  db.prepare(`UPDATE organizations SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(orgId);
  audit(db, { userId: r.owner_user_id, actor: `Release Steward (${actor})`, action: "organisation.platform_changed", subject: r.name, summary: `Release Steward ${parts.join("; ")}`, details: { ...input } });
  changed(r.owner_user_id, `Release Steward ${parts.join("; ")}`);
  return orgOf(db, r.owner_user_id)!;
}
