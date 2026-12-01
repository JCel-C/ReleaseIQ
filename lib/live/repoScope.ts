import type { DatabaseSync } from "node:sqlite";
import { repositoriesOf, type RepoScope } from "./views";

/**
 * The top-bar repository picker: which of the workspace's repositories the screens show.
 * Stored per browser in a cookie (comma-separated repository ids); empty or missing = all.
 */
export const REPO_SCOPE_COOKIE = "riq_repos";

export function parseScope(raw: string | undefined | null): number[] {
  return [...new Set((raw ?? "").split(",").map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
}

/** Ids that belong to the workspace; null when nothing (or everything) is selected. */
export function resolveScope(db: DatabaseSync, userId: number, raw: string | undefined | null): RepoScope {
  const owned = repositoriesOf(db, userId).map((r) => r.id);
  const picked = parseScope(raw).filter((id) => owned.includes(id));
  return picked.length && picked.length < owned.length ? picked.sort((a, b) => a - b) : null;
}
