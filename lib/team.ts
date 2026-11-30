import type { DatabaseSync } from "node:sqlite";
import type { UserRow } from "./db/queries";
import { audit } from "./governance/audit";
import { publish } from "./live/bus";

/**
 * Teams: several people, each holding approval roles, working on one workspace.
 *
 * The person who connected the repositories owns the workspace (all data is stored under their
 * user id, as before). Members are added by GitHub username; when one signs in with GitHub they
 * see the owner's workspace and act as themselves. A member can only decide approvals for the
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
  const membership = ownsRepositories(db, person.id)
    ? undefined
    : (db.prepare(`SELECT * FROM team_members WHERE login = ? AND owner_user_id <> ? ORDER BY id LIMIT 1`).get(person.login, person.id) as unknown as Row | undefined);
  if (membership) {
    if (membership.user_id !== person.id) db.prepare(`UPDATE team_members SET user_id = ? WHERE id = ?`).run(person.id, membership.id);
    const owner = userById(db, membership.owner_user_id);
    return { ...person, id: membership.owner_user_id, personId: person.id, roles: parseRoles(membership.roles), admin: Boolean(membership.is_admin), isOwner: false, workspace: { ownerId: membership.owner_user_id, ownerLogin: owner?.login ?? "", ownerName: owner?.name ?? null } };
  }
  const self = db.prepare(`SELECT roles FROM team_members WHERE owner_user_id = ? AND login = ?`).get(person.id, person.login) as unknown as { roles: string } | undefined;
  return { ...person, personId: person.id, roles: self ? parseRoles(self.roles) : [...APPROVAL_ROLES], admin: true, isOwner: true, workspace: { ownerId: person.id, ownerLogin: person.login, ownerName: person.name } };
}

export const holdsRole = (v: Pick<Viewer, "roles">, role: string) => v.roles.includes(role);

/** The workspace's people, owner first. */
export function listTeam(db: DatabaseSync, ownerId: number): TeamMember[] {
  const owner = db.prepare(`SELECT id, login, name, avatar_url FROM users WHERE id = ?`).get(ownerId) as unknown as { id: number; login: string; name: string | null; avatar_url: string | null } | undefined;
  const rows = db
    .prepare(`SELECT t.*, u.name, u.avatar_url, u.login AS user_login FROM team_members t LEFT JOIN users u ON u.id = t.user_id WHERE t.owner_user_id = ? ORDER BY t.login`)
    .all(ownerId) as unknown as (Row & { name: string | null; avatar_url: string | null })[];
  const out: TeamMember[] = [];
  if (owner) {
    const self = rows.find((r) => r.login.toLowerCase() === owner.login.toLowerCase());
    out.push({ id: self?.id ?? 0, login: owner.login, name: owner.name, avatarUrl: owner.avatar_url, roles: self ? parseRoles(self.roles) : [...APPROVAL_ROLES], admin: true, isOwner: true, joined: true, addedBy: owner.login, addedAt: self?.added_at ?? "" });
  }
  for (const r of rows) {
    if (owner && r.login.toLowerCase() === owner.login.toLowerCase()) continue;
    out.push({ id: r.id, login: r.login, name: r.name, avatarUrl: r.avatar_url, roles: parseRoles(r.roles), admin: Boolean(r.is_admin), isOwner: false, joined: r.user_id !== null, addedBy: r.added_by, addedAt: r.added_at });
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
  db.prepare(`DELETE FROM team_members WHERE id = ?`).run(id);
  changed(db, ownerId, actor, "team.member_removed", row.login, `Removed ${row.login} from the team`, { login: row.login, roles: parseRoles(row.roles) });
}
