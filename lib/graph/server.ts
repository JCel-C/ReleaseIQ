import type { DatabaseSync } from "node:sqlite";
import { listManifests, listRepositories } from "../db/queries";
import { getAssessment } from "../engine/store";
import { buildGraph, type PullText, type RepoSource } from "./build";
import type { ReleaseProfile } from "./impact";
import type { DependencyGraph } from "./types";

/** Build the dependency graph from a user's imported repositories, manifests and PRs. */
export function loadGraph(db: DatabaseSync, userId: number): DependencyGraph {
  const repos = listRepositories(db, userId);
  const files = new Map<number, Record<string, string>>();
  for (const m of listManifests(db, userId)) (files.get(m.repository_id) ?? files.set(m.repository_id, {}).get(m.repository_id)!)[m.path] = m.content;
  const sources: RepoSource[] = repos.map((r) => ({ repositoryId: r.id, name: r.name, fullName: r.full_name, files: files.get(r.id) ?? {} }));
  const pulls = db
    .prepare(
      `SELECT p.repository_id AS repositoryId, p.number, p.title, p.body FROM pull_requests p
       JOIN repositories r ON r.id = p.repository_id WHERE r.user_id = ?
       ORDER BY p.repository_id, p.updated_at DESC`,
    )
    .all(userId) as unknown as PullText[];
  return buildGraph(sources, pulls);
}

/** Release profile for impact propagation, from the stored Release Intelligence assessment. */
export function profileFromAssessment(db: DatabaseSync, repositoryId: number, releaseId: number): ReleaseProfile | null {
  const a = getAssessment(db, repositoryId, releaseId);
  if (!a) return null;
  const cats = (a.signals as { categories?: Record<string, number>; breakingChanges?: number }) ?? {};
  return {
    tag: a.tagName,
    riskLevel: a.risk.level as ReleaseProfile["riskLevel"],
    breaking: (cats.breakingChanges ?? 0) > 0,
    apiChange: (cats.categories?.api ?? 0) > 0,
    dataChange: (cats.categories?.migration ?? 0) + (cats.categories?.data ?? 0) > 0,
  };
}
