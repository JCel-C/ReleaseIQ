import type { DatabaseSync } from "node:sqlite";
import type { Assessment } from "../engine/types";
import { cachedWorkItems, jiraProjectsOf, listConnectors } from "./connectors";
import { refsIn, type WorkItemRef } from "./refs";
import { buildTree, type LinkedPull, type LinkedWork } from "./tree";

export type { LinkedPull, LinkedWork, WorkNode } from "./tree";

/**
 * Which work items a release or pull request relates to: references found in its pull requests
 * (title, description, branch) and commits, resolved against the connector cache into an
 * epic → feature → story → task tree. DB only, no network: fetching happens after syncs.
 */

export interface ChangeSubject {
  type: "release" | "pr";
  repositoryId: number;
  ref: number; // release id or PR number
  assessment: Pick<Assessment, "attributed">;
}

export const refLabel = (r: WorkItemRef) => (r.kind === "azure" ? `AB#${r.key}` : r.key);

/** The change's pull requests and commits with the work item references in each. */
export function changeRefs(db: DatabaseSync, userId: number, s: ChangeSubject): { pulls: LinkedPull[]; refs: WorkItemRef[] } {
  const o = { jiraProjects: jiraProjectsOf(db, userId) };
  const numbers = s.type === "pr" ? [s.ref] : s.assessment.attributed?.pulls ?? [];
  const pullRows = numbers.length
    ? (db.prepare(`SELECT number, title, body, head_ref FROM pull_requests WHERE repository_id = ? AND number IN (${numbers.map(() => "?").join(",")})`).all(s.repositoryId, ...numbers) as unknown as { number: number; title: string; body: string | null; head_ref: string | null }[])
    : [];
  const pulls = pullRows
    .map((p) => ({ number: p.number, title: p.title, refs: refsIn([p.title, p.body, p.head_ref], o) }))
    .sort((a, b) => a.number - b.number);
  const shas = s.type === "release" ? s.assessment.attributed?.commits ?? [] : [];
  const commitRefs = shas.length
    ? refsIn((db.prepare(`SELECT message FROM commits WHERE repository_id = ? AND sha IN (${shas.map(() => "?").join(",")})`).all(s.repositoryId, ...shas) as unknown as { message: string }[]).map((c) => c.message), o)
    : [];
  const all = new Map<string, WorkItemRef>();
  for (const r of [...pulls.flatMap((p) => p.refs), ...commitRefs]) all.set(`${r.kind}:${r.key}`, r);
  return { pulls: pulls.map((p) => ({ ...p, refs: p.refs.map(refLabel) })), refs: [...all.values()] };
}

/** References in a repository's most recent pull requests and commits: what a sync should fetch. */
export function recentRepoRefs(db: DatabaseSync, userId: number, repositoryId: number, limit = 200): WorkItemRef[] {
  const o = { jiraProjects: jiraProjectsOf(db, userId) };
  const prs = db.prepare(`SELECT title, body, head_ref FROM pull_requests WHERE repository_id = ? ORDER BY updated_at DESC LIMIT ?`).all(repositoryId, limit) as unknown as { title: string; body: string | null; head_ref: string | null }[];
  const commits = db.prepare(`SELECT message FROM commits WHERE repository_id = ? ORDER BY committed_at DESC LIMIT ?`).all(repositoryId, limit) as unknown as { message: string }[];
  return refsIn([...prs.flatMap((p) => [p.title, p.body, p.head_ref]), ...commits.map((c) => c.message)], o);
}

/** For the policy and methodology checks: how many of the change's pull requests reference a work item. */
export function traceabilityOf(db: DatabaseSync, userId: number, s: ChangeSubject): { linked: number; total: number } {
  const { pulls } = changeRefs(db, userId, s);
  return { linked: pulls.filter((p) => p.refs.length).length, total: pulls.length };
}

export function linkedWork(db: DatabaseSync, userId: number, s: ChangeSubject): LinkedWork {
  const { pulls, refs } = changeRefs(db, userId, s);
  const connectors = listConnectors(db, userId).map((c) => c.kind);
  const items = cachedWorkItems(db, userId, refs);
  const direct = new Set(refs.map((r) => `${r.kind}:${r.key}`));
  return {
    connectors,
    pulls,
    linkedPulls: pulls.filter((p) => p.refs.length).length,
    totalPulls: pulls.length,
    refs,
    tree: buildTree([...items.values()], direct),
    unresolved: refs
      .filter((r) => !items.has(`${r.kind}:${r.key}`) || items.get(`${r.kind}:${r.key}`)!.missing)
      .map((ref) => ({ ref, reason: !connectors.includes(ref.kind) ? ("no connector" as const) : items.get(`${ref.kind}:${ref.key}`)?.missing ? ("not found" as const) : ("not fetched yet" as const) })),
  };
}
