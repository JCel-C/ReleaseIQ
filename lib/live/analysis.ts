import type { DatabaseSync } from "node:sqlite";
import { loadAssessmentDocument } from "../engine";
import { governanceFor, syncApprovals, type SubjectGovernance } from "../governance/store";
import { similarForRelease } from "../memory/store";
import type { SimilarityResult } from "../memory/types";
import { liveInsights, type ChangeInsights } from "./insights";
import { liveDetail, prItems, releaseItems, type LiveDetail, type LiveItem, type RepoScope } from "./views";

export interface AnalysisSelection {
  slug: string;
  d: LiveDetail;
  governance: SubjectGovernance;
  similar: SimilarityResult | null;
  insights: ChangeInsights;
}

/**
 * The AI Analysis screen for a workspace: open PRs and the latest releases, riskiest first, and the
 * full assessment of the selected one (the requested id if it's in the queue, else the riskiest).
 * Everything comes from the stored assessments, so it's current as soon as a sync or webhook lands.
 */
export function analysisFor(db: DatabaseSync, userId: number, id?: string, releases = 15, scope?: RepoScope): { queue: LiveItem[]; sel: AnalysisSelection | null } {
  const queue = [...prItems(db, userId, "open", scope), ...releaseItems(db, userId, releases, scope)].sort((a, b) => b.risk - a.risk || (a.at < b.at ? 1 : -1));
  const slugs = queue.map((q) => q.href.replace("/releases/", ""));
  const slug = id && slugs.includes(id) ? id : slugs[0];
  if (!slug) return { queue, sel: null };
  const d = liveDetail(db, userId, slug, (repoId, releaseId) => loadAssessmentDocument(db, repoId, releaseId));
  if (!d) return { queue, sel: null };
  syncApprovals(db, userId);
  const governance = governanceFor(db, userId, { type: d.kind, repositoryId: d.repositoryId, ref: d.kind === "pr" ? d.prNumber! : d.releaseId!, author: d.author, assessment: d.assessment });
  const similar = d.kind === "release" && d.releaseId ? similarForRelease(db, userId, d.releaseId, 4) : null;
  return { queue, sel: { slug, d, governance, similar, insights: liveInsights(db, userId, d, governance, similar) } };
}
