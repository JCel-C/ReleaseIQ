import type { DatabaseSync } from "node:sqlite";
import { readYamlKeys } from "../graph/manifests";
import { resolveMethodology, resolveMethodologyId } from "./custom";
import type { Methodology } from "./types";

/**
 * Which methodology a repository follows: the setting in Release Steward, else `methodology:` in the
 * repository's .releasesteward.yml (or the older .releaseiq.yml; a built-in name or one of the organisation's own), else the
 * workspace default. No dependency on workspace settings code, so governance can use it.
 */

export interface RepoMethodology {
  repositoryId: number;
  methodology: string | null;
  source: "set in Release Steward" | ".releasesteward.yml" | ".releaseiq.yml" | "workspace default" | "not set";
  declared: string | null; // what .releasesteward.yml (or the older .releaseiq.yml) says, if anything
}

export function defaultMethodologyOf(db: DatabaseSync, ownerId: number): string | null {
  const row = db.prepare(`SELECT settings FROM workspace_settings WHERE user_id = ?`).get(ownerId) as unknown as { settings: string } | undefined;
  try {
    const id = row ? (JSON.parse(row.settings).defaultMethodology as string | null) : null;
    return id && resolveMethodology(db, ownerId, id) ? id : null;
  } catch {
    return null;
  }
}

export function methodologyFor(db: DatabaseSync, ownerId: number, repositoryId: number, defaultId: string | null = defaultMethodologyOf(db, ownerId)): RepoMethodology {
  const set = db.prepare(`SELECT m.methodology FROM repository_methodology m JOIN repositories r ON r.id = m.repository_id WHERE m.repository_id = ? AND r.user_id = ?`).get(repositoryId, ownerId) as unknown as { methodology: string } | undefined;
  // .releasesteward.yml wins over the older .releaseiq.yml when a repository has both.
  const yml = db.prepare(`SELECT path, content FROM repository_manifests WHERE repository_id = ? AND path IN ('.releasesteward.yml', '.releaseiq.yml') ORDER BY path = '.releasesteward.yml' DESC LIMIT 1`).get(repositoryId) as unknown as { path: ".releasesteward.yml" | ".releaseiq.yml"; content: string } | undefined;
  const declared = yml ? resolveMethodologyId(db, ownerId, readYamlKeys(yml.content).methodology) : null;
  if (set && resolveMethodology(db, ownerId, set.methodology)) return { repositoryId, methodology: set.methodology, source: "set in Release Steward", declared };
  if (declared && yml) return { repositoryId, methodology: declared, source: yml.path, declared };
  if (defaultId) return { repositoryId, methodology: defaultId, source: "workspace default", declared };
  return { repositoryId, methodology: null, source: "not set", declared };
}

/** The compiled methodology a repository follows, or null. */
export function repositoryMethodology(db: DatabaseSync, ownerId: number, repositoryId: number, defaultId?: string | null): Methodology | null {
  return resolveMethodology(db, ownerId, methodologyFor(db, ownerId, repositoryId, defaultId === undefined ? defaultMethodologyOf(db, ownerId) : defaultId).methodology);
}
