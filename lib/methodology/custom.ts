import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { orgState } from "../org";
import { compile, METHODOLOGIES, METHODOLOGY_BY_ID, normalizeMethodology, type Methodology, type MethodologyDef } from "./index";
import { parseDefinitionText, validateDefinition, type DefinitionError } from "./schema";

/**
 * Each organisation's own delivery methodologies: imported as YAML/JSON, built in the app, or
 * copied from a built-in template. Every save is a new, immutable version; the latest is the one
 * in use, and old versions stay readable for audit. Referenced everywhere as "custom:<slug>".
 */

export class MethodologyError extends Error {
  constructor(message: string, readonly status = 400, readonly errors: DefinitionError[] = []) {
    super(message);
  }
}

export interface CustomMethodology {
  id: string; // custom:<slug>
  slug: string;
  version: number;
  versions: number;
  definition: MethodologyDef;
  source: string;
  note: string | null;
  createdBy: string;
  createdAt: string; // of this version
  firstCreatedAt: string;
  archived: boolean;
}

interface Row {
  slug: string;
  version: number;
  definition: string;
  source: string;
  note: string | null;
  created_by: string;
  created_at: string;
  archived_at: string | null;
}

const toCustom = (r: Row, versions: number, first: string): CustomMethodology => ({
  id: `custom:${r.slug}`,
  slug: r.slug,
  version: r.version,
  versions,
  definition: JSON.parse(r.definition) as MethodologyDef,
  source: r.source,
  note: r.note,
  createdBy: r.created_by,
  createdAt: r.created_at,
  firstCreatedAt: first,
  archived: Boolean(r.archived_at),
});

/** Latest version of each of the organisation's methodologies. */
export function listCustom(db: DatabaseSync, ownerId: number, o: { includeArchived?: boolean } = {}): CustomMethodology[] {
  const rows = db
    .prepare(
      `SELECT m.*, (SELECT COUNT(*) FROM custom_methodologies v WHERE v.owner_user_id = m.owner_user_id AND v.slug = m.slug) AS n,
              (SELECT MIN(created_at) FROM custom_methodologies v WHERE v.owner_user_id = m.owner_user_id AND v.slug = m.slug) AS first
       FROM custom_methodologies m
       WHERE m.owner_user_id = ? AND m.version = (SELECT MAX(version) FROM custom_methodologies v WHERE v.owner_user_id = m.owner_user_id AND v.slug = m.slug)
       ORDER BY m.slug`,
    )
    .all(ownerId) as unknown as (Row & { n: number; first: string })[];
  return rows.filter((r) => o.includeArchived || !r.archived_at).map((r) => toCustom(r, r.n, r.first));
}

export function getCustom(db: DatabaseSync, ownerId: number, slug: string, version?: number): CustomMethodology | null {
  const r = (version
    ? db.prepare(`SELECT * FROM custom_methodologies WHERE owner_user_id = ? AND slug = ? AND version = ?`).get(ownerId, slug, version)
    : db.prepare(`SELECT * FROM custom_methodologies WHERE owner_user_id = ? AND slug = ? ORDER BY version DESC LIMIT 1`).get(ownerId, slug)) as unknown as Row | undefined;
  if (!r) return null;
  const meta = db.prepare(`SELECT COUNT(*) AS n, MIN(created_at) AS first FROM custom_methodologies WHERE owner_user_id = ? AND slug = ?`).get(ownerId, slug) as unknown as { n: number; first: string };
  return toCustom(r, meta.n, meta.first);
}

export function versionsOf(db: DatabaseSync, ownerId: number, slug: string): { version: number; createdBy: string; createdAt: string; source: string; note: string | null }[] {
  return (db.prepare(`SELECT version, created_by, created_at, source, note FROM custom_methodologies WHERE owner_user_id = ? AND slug = ? ORDER BY version DESC`).all(ownerId, slug) as unknown as { version: number; created_by: string; created_at: string; source: string; note: string | null }[]).map((v) => ({ version: v.version, createdBy: v.created_by, createdAt: v.created_at, source: v.source, note: v.note }));
}

// ------------------------------------------------------------------ resolving (with a small compile cache)

const cache = new Map<string, Methodology>();
function compiled(ownerId: number, c: CustomMethodology): Methodology {
  const key = `${ownerId}:${c.slug}:${c.version}`;
  let m = cache.get(key);
  if (!m) {
    m = compile(c.definition, { custom: true, version: c.version });
    if (cache.size > 500) cache.clear();
    cache.set(key, m);
  }
  return m;
}

/** A built-in id or "custom:<slug>" (latest version, not archived) → a methodology to evaluate. */
export function resolveMethodology(db: DatabaseSync, ownerId: number, id: string | null | undefined): Methodology | null {
  if (!id) return null;
  if (METHODOLOGY_BY_ID.has(id)) return METHODOLOGY_BY_ID.get(id)!;
  const slug = id.startsWith("custom:") ? id.slice(7) : null;
  if (!slug) return null;
  const c = getCustom(db, ownerId, slug);
  return c && !c.archived ? compiled(ownerId, c) : null;
}

/** Built-ins plus the organisation's own (latest versions). */
export function methodologiesFor(db: DatabaseSync, ownerId: number): Methodology[] {
  return [...METHODOLOGIES, ...listCustom(db, ownerId).map((c) => compiled(ownerId, c))];
}

/** What a person or .releasesteward.yml typed → an id: built-in names and spellings, "custom:x", or a custom methodology's id/name. */
export function resolveMethodologyId(db: DatabaseSync, ownerId: number, raw: unknown): string | null {
  const n = normalizeMethodology(raw);
  if (n && resolveMethodology(db, ownerId, n)) return n;
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  const hit = listCustom(db, ownerId).find((c) => c.slug === v || c.definition.name.toLowerCase() === v || c.definition.short.toLowerCase() === v);
  return hit ? hit.id : null;
}

// ------------------------------------------------------------------ saving

const changedEvent = (ownerId: number, title: string) => publish({ userId: ownerId, repositoryId: 0, repository: "", type: "governance.changed", title, href: "/methodologies" });

/** Plain-English differences between two versions, for the audit log. */
export function diffDefinitions(a: MethodologyDef, b: MethodologyDef): string[] {
  const out: string[] = [];
  const byId = (xs: { id: string }[]) => new Map(xs.map((x) => [x.id, JSON.stringify(x)]));
  const [pa, pb] = [byId(a.practices), byId(b.practices)];
  for (const id of pb.keys()) if (!pa.has(id)) out.push(`added practice ${id}`);
  for (const id of pa.keys()) if (!pb.has(id)) out.push(`removed practice ${id}`);
  for (const [id, v] of pb) if (pa.has(id) && pa.get(id) !== v) out.push(`changed practice ${id}`);
  const [ga, gb] = [byId(a.gates ?? []), byId(b.gates ?? [])];
  for (const id of gb.keys()) if (!ga.has(id)) out.push(`added gate ${id}`);
  for (const id of ga.keys()) if (!gb.has(id)) out.push(`removed gate ${id}`);
  for (const [id, v] of gb) if (ga.has(id) && ga.get(id) !== v) out.push(`changed gate ${id}`);
  const ra = new Set(a.requiredApprovals ?? []);
  const rb = new Set(b.requiredApprovals ?? []);
  for (const r of rb) if (!ra.has(r)) out.push(`now requires ${r} sign-off`);
  for (const r of ra) if (!rb.has(r)) out.push(`no longer requires ${r} sign-off`);
  if (JSON.stringify(a.preset ?? []) !== JSON.stringify(b.preset ?? [])) out.push("changed the policy preset");
  if (a.name !== b.name || a.short !== b.short || a.summary !== b.summary) out.push("changed the name or description");
  return out;
}

/**
 * Save a methodology from YAML/JSON text or a definition object. A new id creates it (within the
 * plan's limit); an existing id publishes a new version (unless nothing changed).
 */
export function saveCustom(
  db: DatabaseSync,
  ownerId: number,
  actor: string,
  input: { text?: unknown; definition?: unknown; source?: unknown; note?: unknown },
): { methodology: CustomMethodology; created: boolean; unchanged: boolean; changes: string[] } {
  const v = typeof input.text === "string" ? parseDefinitionText(input.text, { custom: true }) : validateDefinition(input.definition, { custom: true });
  if (!v.ok) throw new MethodologyError(`The methodology has ${v.errors.length} problem${v.errors.length === 1 ? "" : "s"}`, 400, v.errors);
  const def = v.def;
  const latest = getCustom(db, ownerId, def.id);
  const source = typeof input.source === "string" && /^(builder|import|repository|template:[a-z-]+)$/.test(input.source) ? input.source : "builder";
  const note = typeof input.note === "string" && input.note.trim() ? input.note.trim().slice(0, 300) : null;

  if (!latest || latest.archived) {
    const s = orgState(db, ownerId);
    const limit = s?.state.plan.methodologies ?? null;
    if (s?.state.readOnly) throw new MethodologyError(s.state.reason!, 402);
    if (!latest && limit !== null && listCustom(db, ownerId).length >= limit)
      throw new MethodologyError(`The ${s!.state.plan.name} plan includes ${limit} custom methodolog${limit === 1 ? "y" : "ies"}. Archive one, or request a bigger plan on the Organisation page.`, 402);
  }
  if (latest && !latest.archived && JSON.stringify(latest.definition) === JSON.stringify(def)) return { methodology: latest, created: false, unchanged: true, changes: [] };

  const version = (latest?.version ?? 0) + 1;
  const changes = latest ? diffDefinitions(latest.definition, def) : [];
  db.prepare(`INSERT INTO custom_methodologies (owner_user_id, slug, version, definition, source, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(ownerId, def.id, version, JSON.stringify(def), source, note, actor);
  if (latest?.archived) db.prepare(`UPDATE custom_methodologies SET archived_at = NULL WHERE owner_user_id = ? AND slug = ?`).run(ownerId, def.id);
  audit(db, {
    userId: ownerId,
    actor,
    action: latest ? "methodology.version_published" : "methodology.created",
    subject: def.name,
    summary: latest ? `Published version ${version} of ${def.name}${changes.length ? `: ${changes.join("; ")}` : ""}` : `Created the methodology ${def.name} (${def.practices.length} practices${def.gates?.length ? `, ${def.gates.length} gates` : ""}) from ${source.replace("template:", "the template ")}`,
    details: { slug: def.id, version, source, note, changes },
  });
  changedEvent(ownerId, `${def.name} ${latest ? `version ${version} published` : "created"}`);
  return { methodology: getCustom(db, ownerId, def.id)!, created: !latest, unchanged: false, changes };
}

/** Where a methodology is in use: repositories set to it, and whether it's the workspace default. */
export function usageOf(db: DatabaseSync, ownerId: number, id: string): { repositories: string[]; isDefault: boolean } {
  const repos = (db.prepare(`SELECT r.full_name FROM repository_methodology m JOIN repositories r ON r.id = m.repository_id WHERE r.user_id = ? AND m.methodology = ? ORDER BY r.full_name`).all(ownerId, id) as unknown as { full_name: string }[]).map((r) => r.full_name);
  const s = db.prepare(`SELECT settings FROM workspace_settings WHERE user_id = ?`).get(ownerId) as unknown as { settings: string } | undefined;
  let isDefault = false;
  try {
    isDefault = s ? JSON.parse(s.settings).defaultMethodology === id : false;
  } catch {
    /* no settings */
  }
  return { repositories: repos, isDefault };
}

/** Archive (hide) a methodology. Refused while repositories or the workspace default use it. History is kept. */
export function archiveCustom(db: DatabaseSync, ownerId: number, actor: string, slug: string): void {
  const c = getCustom(db, ownerId, slug);
  if (!c || c.archived) throw new MethodologyError("Methodology not found", 404);
  const u = usageOf(db, ownerId, c.id);
  if (u.repositories.length || u.isDefault)
    throw new MethodologyError(`${c.definition.name} is still in use (${[...u.repositories, ...(u.isDefault ? ["workspace default"] : [])].join(", ")}). Choose another methodology for ${u.repositories.length === 1 || (!u.repositories.length && u.isDefault) ? "it" : "them"} first.`, 409);
  db.prepare(`UPDATE custom_methodologies SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE owner_user_id = ? AND slug = ?`).run(ownerId, slug);
  audit(db, { userId: ownerId, actor, action: "methodology.archived", subject: c.definition.name, summary: `Archived the methodology ${c.definition.name} (${c.versions} version${c.versions === 1 ? "" : "s"} kept for the record)`, details: { slug } });
  changedEvent(ownerId, `${c.definition.name} archived`);
}
