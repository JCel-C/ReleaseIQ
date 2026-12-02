import type { DatabaseSync } from "node:sqlite";
import type { UserRow } from "./db/queries";
import { audit } from "./governance/audit";
import { publish } from "./live/bus";
import { assertCanAddMember, OrgError } from "./org";

/**
 * Teams: several people, each holding approval roles, working on one workspace.
 *
 * The person who connected the repositories owns the workspace (all data is stored under their
 * user id, as before). Members are added by GitHub username (and sign in with GitHub), or by work
 * email after a Microsoft Entra directory check (and sign in with Microsoft, lib/entra). Either way
 * they see the owner's workspace and act as themselves. A member can only decide approvals for the
 * roles they hold. Admins (the owner, plus members marked admin) connect repositories, change
 * policies and manage the team.
 *
 * Until anyone is added, the owner holds every role, so a one-person setup works as before.
 */

/** Every role the engine can request (lib/engine/narrative.ts). tests/team.test.mts keeps the two in sync. */
export const APPROVAL_ROLES = [
  "Engineering lead",
  "Security",
  "Database owner / DBA",
  "Data owner",
  "Finance operations",
  "Platform / SRE",
  "API owner",
  "Change Advisory Board",
] as const;

/** The signed-in person, resolved to the workspace they work in. `id` is the workspace (data scope). */
export interface Viewer extends UserRow {
  /** The signed-in person's own user id (sessions, read state). */
  personId: number;
  roles: string[];
  admin: boolean;
  isOwner: boolean;
  workspace: { ownerId: number; ownerLogin: string; ownerName: string | null };
}

export interface TeamMember {
  id: number; // 0 for the owner when no row is stored for them
  login: string;
  name: string | null;
  avatarUrl: string | null;
  roles: string[];
  admin: boolean;
  isOwner: boolean;
  joined: boolean; // has signed in at least once
  addedBy: string;
  addedAt: string;
  /** Present for people added by work email: the identity confirmed in Microsoft Entra. */
  entra: EntraIdentity | null;
  /** Has set up a ReleaseIQ authenticator app. */
  mfa: boolean;
}

export interface EntraIdentity {
  email: string;
  upn: string | null;
  displayName: string | null;
  jobTitle: string | null;
  department: string | null;
  guest: boolean;
  enabled: boolean;
  verifiedAt: string;
  signedInAt: string | null;
  welcomeSentAt: string | null;
  welcomeError: string | null;
}

export class TeamError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

interface Row {
  id: number;
  owner_user_id: number;
  login: string;
  roles: string;
  is_admin: number;
  user_id: number | null;
  added_by: string;
  added_at: string;
}

interface EntraCols {
  e_email: string | null;
  e_upn: string | null;
  e_name: string | null;
  e_job: string | null;
  e_dept: string | null;
  e_type: string | null;
  e_enabled: number | null;
  e_verified: string | null;
  e_signed: string | null;
  e_sent: string | null;
  e_err: string | null;
}

const GITHUB_LOGIN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const parseRoles = (json: string): string[] => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : [];
  } catch {
    return [];
  }
};

export function validRoles(roles: unknown): string[] {
  if (!Array.isArray(roles)) throw new TeamError("roles must be a list");
  const out = [...new Set(roles)];
  for (const r of out) if (typeof r !== "string" || !(APPROVAL_ROLES as readonly string[]).includes(r)) throw new TeamError(`Unknown role: ${String(r)}`);
  return APPROVAL_ROLES.filter((r) => out.includes(r));
}

const ownsRepositories = (db: DatabaseSync, userId: number) => Boolean(db.prepare(`SELECT 1 FROM repositories WHERE user_id = ? LIMIT 1`).get(userId));
const userById = (db: DatabaseSync, id: number) => db.prepare(`SELECT id, login, name FROM users WHERE id = ?`).get(id) as unknown as { id: number; login: string; name: string | null } | undefined;

/**
 * Resolve the signed-in person to their workspace. Someone with their own connected repositories
 * works in their own workspace; otherwise, if a workspace lists their GitHub username, they work
 * in that one. Everyone else gets an empty workspace of their own (the demo views).
 */
export function resolveViewer(db: DatabaseSync, person: UserRow): Viewer {
  // Microsoft sign-ins (negative github_id) only ever see the workspace that confirmed them.
  const microsoft = person.github_id < 0;
  const membership = microsoft
    ? (db.prepare(`SELECT t.* FROM team_members t JOIN member_entra e ON e.member_id = t.id WHERE t.user_id = ? AND e.account_enabled = 1 ORDER BY e.signed_in_at DESC LIMIT 1`).get(person.id) as unknown as Row | undefined)
    : ownsRepositories(db, person.id)
      ? undefined
      : (db.prepare(`SELECT * FROM team_members WHERE login = ? AND owner_user_id <> ? AND login NOT LIKE '%@%' ORDER BY id LIMIT 1`).get(person.login, person.id) as unknown as Row | undefined);
  if (microsoft && !membership) return { ...person, personId: person.id, roles: [], admin: false, isOwner: false, workspace: { ownerId: person.id, ownerLogin: person.login, ownerName: person.name } };
  if (membership) {
    if (membership.user_id !== person.id) db.prepare(`UPDATE team_members SET user_id = ? WHERE id = ?`).run(person.id, membership.id);
    const owner = userById(db, membership.owner_user_id);
    return { ...person, id: membership.owner_user_id, personId: person.id, roles: parseRoles(membership.roles), admin: Boolean(membership.is_admin), isOwner: false, workspace: { ownerId: membership.owner_user_id, ownerLogin: owner?.login ?? "", ownerName: owner?.name ?? null } };
  }
  const self = db.prepare(`SELECT roles FROM team_members WHERE owner_user_id = ? AND login = ?`).get(person.id, person.login) as unknown as { roles: string } | undefined;
  return { ...person, personId: person.id, roles: self ? parseRoles(self.roles) : [...APPROVAL_ROLES], admin: true, isOwner: true, workspace: { ownerId: person.id, ownerLogin: person.login, ownerName: person.name } };
}

/** Plan limit on people, as a TeamError so the team routes report it. */
export function memberLimit(db: DatabaseSync, ownerId: number) {
  try {
    assertCanAddMember(db, ownerId);
  } catch (e) {
    if (e instanceof OrgError) throw new TeamError(e.message, e.status);
    throw e;
  }
}

export const holdsRole = (v: Pick<Viewer, "roles">, role: string) => v.roles.includes(role);

/** The workspace's people, owner first. */
export function listTeam(db: DatabaseSync, ownerId: number): TeamMember[] {
  const owner = db.prepare(`SELECT id, login, name, avatar_url FROM users WHERE id = ?`).get(ownerId) as unknown as { id: number; login: string; name: string | null; avatar_url: string | null } | undefined;
  const rows = db
    .prepare(
      `SELECT t.*, u.name, u.avatar_url, u.login AS user_login, e.email AS e_email, e.upn AS e_upn, e.display_name AS e_name, e.job_title AS e_job, e.department AS e_dept, e.user_type AS e_type,
              e.account_enabled AS e_enabled, e.verified_at AS e_verified, e.signed_in_at AS e_signed, e.welcome_sent_at AS e_sent, e.welcome_error AS e_err
       FROM team_members t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN member_entra e ON e.member_id = t.id WHERE t.owner_user_id = ? ORDER BY t.login`,
    )
    .all(ownerId) as unknown as (Row & EntraCols & { name: string | null; avatar_url: string | null })[];
  const hasMfa = (userId: number) => Boolean(db.prepare(`SELECT 1 FROM user_mfa WHERE user_id = ? AND confirmed_at IS NOT NULL`).get(userId));
  const out: TeamMember[] = [];
  if (owner) {
    const self = rows.find((r) => r.login.toLowerCase() === owner.login.toLowerCase());
    out.push({ id: self?.id ?? 0, login: owner.login, name: owner.name, avatarUrl: owner.avatar_url, roles: self ? parseRoles(self.roles) : [...APPROVAL_ROLES], admin: true, isOwner: true, joined: true, addedBy: owner.login, addedAt: self?.added_at ?? "", entra: null, mfa: hasMfa(owner.id) });
  }
  for (const r of rows) {
    if (owner && r.login.toLowerCase() === owner.login.toLowerCase()) continue;
    const entra: EntraIdentity | null = r.e_email
      ? { email: r.e_email, upn: r.e_upn, displayName: r.e_name, jobTitle: r.e_job, department: r.e_dept, guest: r.e_type === "Guest", enabled: Boolean(r.e_enabled), verifiedAt: r.e_verified!, signedInAt: r.e_signed, welcomeSentAt: r.e_sent, welcomeError: r.e_err }
      : null;
    out.push({ id: r.id, login: r.login, name: r.name ?? entra?.displayName ?? null, avatarUrl: r.avatar_url, roles: parseRoles(r.roles), admin: Boolean(r.is_admin), isOwner: false, joined: r.user_id !== null || Boolean(r.e_signed), addedBy: r.added_by, addedAt: r.added_at, entra, mfa: r.user_id !== null && hasMfa(r.user_id) });
  }
  return out;
}

/** Who holds each role, for "Waiting for …" hints. */
export function roleHolders(db: DatabaseSync, ownerId: number): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of listTeam(db, ownerId)) for (const r of m.roles) (out[r] ??= []).push(m.login);
  return out;
}

function changed(db: DatabaseSync, ownerId: number, actor: string, action: string, subject: string, summary: string, details: Record<string, unknown>) {
  audit(db, { userId: ownerId, actor, action, subject, summary, details });
  publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title: summary, href: "/team" });
}

export function addMember(db: DatabaseSync, ownerId: number, actor: string, input: { login?: unknown; roles?: unknown; admin?: unknown }): TeamMember {
  const login = typeof input.login === "string" ? input.login.trim().replace(/^@/, "") : "";
  if (!GITHUB_LOGIN.test(login)) throw new TeamError("Enter a valid GitHub username");
  const owner = userById(db, ownerId);
  if (owner && owner.login.toLowerCase() === login.toLowerCase()) throw new TeamError("That's the workspace owner. Change their roles in the list instead.");
  if (db.prepare(`SELECT 1 FROM team_members WHERE owner_user_id = ? AND login = ?`).get(ownerId, login)) throw new TeamError(`${login} is already on the team`, 409);
  const roles = validRoles(input.roles ?? []);
  const admin = input.admin === true;
  memberLimit(db, ownerId);
  db.prepare(`INSERT INTO team_members (owner_user_id, login, roles, is_admin, user_id, added_by) VALUES (?, ?, ?, ?, (SELECT id FROM users WHERE login = ? COLLATE NOCASE), ?)`).run(ownerId, login, JSON.stringify(roles), admin ? 1 : 0, login, actor);
  changed(db, ownerId, actor, "team.member_added", login, `Added ${login} to the team${roles.length ? ` as ${roles.join(", ")}` : " (no roles yet)"}${admin ? ", admin" : ""}`, { login, roles, admin });
  return listTeam(db, ownerId).find((m) => m.login.toLowerCase() === login.toLowerCase())!;
}

/** Change roles / admin. `id` 0 (or the owner's row) changes the owner's own roles; the owner stays admin. */
export function updateMember(db: DatabaseSync, ownerId: number, actor: string, id: number, input: { roles?: unknown; admin?: unknown }): TeamMember {
  const owner = userById(db, ownerId);
  if (!owner) throw new TeamError("Workspace not found", 404);
  let row = id ? (db.prepare(`SELECT * FROM team_members WHERE id = ? AND owner_user_id = ?`).get(id, ownerId) as unknown as Row | undefined) : undefined;
  if (id && !row) throw new TeamError("Team member not found", 404);
  const isOwner = !row || row.login.toLowerCase() === owner.login.toLowerCase();
  if (isOwner && !row) {
    db.prepare(`INSERT INTO team_members (owner_user_id, login, roles, is_admin, user_id, added_by) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(owner_user_id, login) DO NOTHING`).run(ownerId, owner.login, JSON.stringify([...APPROVAL_ROLES]), ownerId, actor);
    row = db.prepare(`SELECT * FROM team_members WHERE owner_user_id = ? AND login = ?`).get(ownerId, owner.login) as unknown as Row;
  }
  const before = { roles: parseRoles(row!.roles), admin: isOwner || Boolean(row!.is_admin) };
  const roles = input.roles === undefined ? before.roles : validRoles(input.roles);
  if (isOwner && input.admin === false) throw new TeamError("The workspace owner is always an admin");
  const admin = isOwner ? true : input.admin === undefined ? before.admin : input.admin === true;
  db.prepare(`UPDATE team_members SET roles = ?, is_admin = ? WHERE id = ?`).run(JSON.stringify(roles), admin ? 1 : 0, row!.id);
  const parts = [];
  const added = roles.filter((r) => !before.roles.includes(r));
  const removed = before.roles.filter((r) => !roles.includes(r));
  if (added.length) parts.push(`added ${added.join(", ")}`);
  if (removed.length) parts.push(`removed ${removed.join(", ")}`);
  if (admin !== before.admin) parts.push(admin ? "made admin" : "no longer admin");
  if (parts.length) changed(db, ownerId, actor, "team.member_updated", row!.login, `${row!.login}: ${parts.join("; ")}`, { login: row!.login, before, after: { roles, admin } });
  return listTeam(db, ownerId).find((m) => m.login.toLowerCase() === row!.login.toLowerCase())!;
}

export function removeMember(db: DatabaseSync, ownerId: number, actor: string, id: number): void {
  const owner = userById(db, ownerId);
  const row = db.prepare(`SELECT * FROM team_members WHERE id = ? AND owner_user_id = ?`).get(id, ownerId) as unknown as Row | undefined;
  if (!row) throw new TeamError("Team member not found", 404);
  if (owner && row.login.toLowerCase() === owner.login.toLowerCase()) throw new TeamError("The workspace owner can't be removed");
  // A Microsoft sign-in has no other way in: end their sessions straight away.
  if (row.user_id) db.prepare(`DELETE FROM sessions WHERE user_id = ? AND user_id IN (SELECT user_id FROM entra_users)`).run(row.user_id);
  db.prepare(`DELETE FROM team_members WHERE id = ?`).run(id);
  changed(db, ownerId, actor, "team.member_removed", row.login, `Removed ${row.login} from the team`, { login: row.login, roles: parseRoles(row.roles) });
}
