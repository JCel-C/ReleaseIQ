import { loadAssessmentDocument } from "@/lib/engine";
import { githubConfig } from "@/lib/server/config";
import { deliveryResponse } from "@/lib/server/deliver";
import { deliveryGovernance } from "@/lib/governance/store";
import { error, withUser } from "@/lib/server/http";
import { ownedRelease, type ReleaseCtx } from "../_shared";

export const runtime = "nodejs";

// GET /api/repositories/:id/releases/:releaseId/deliver
//   → lists the formats available for this release's assessment
//   ?format=pr-comment|email|executive-brief|cab-packet|evidence-pack
//   &as=md|html|txt|eml|json|zip   (optional; defaults per format)
//   &to=a@x.com,b@y.com             (email only: recipients for the .eml)
//   &download=1                     (attachment instead of inline)
//
// Every format is rendered from the stored assessment document only, and is stamped with the
// document's creation time, so the same assessment always yields byte-identical files.
export const GET = withUser(async (user, req: Request, { params }: ReleaseCtx) => {
  const owned = await ownedRelease(user.id, params);
  if (!owned) return error("Release not found", 404);
  const { db, repositoryId, releaseId } = owned;
  const doc = loadAssessmentDocument(db, repositoryId, releaseId);
  if (!doc) return error("Release not found", 404);
  const rel = db.prepare(`SELECT html_url, tag_name, author_login FROM releases WHERE id = ?`).get(releaseId) as unknown as { html_url: string; tag_name: string; author_login: string | null } | undefined;
  const governance = deliveryGovernance(db, user.id, { type: "release", repositoryId, ref: releaseId, author: rel?.author_login ?? null, assessment: doc.assessment });
  return deliveryResponse(
    req,
    { assessment: doc.assessment, repository: doc.repository, generatedAt: doc.createdAt, links: { release: rel?.html_url, app: `${githubConfig().appUrl}/releases/live-${releaseId}` }, governance },
    { base: `/api/repositories/${repositoryId}/releases/${releaseId}/deliver`, documentSha256: doc.contentSha256, assessedAt: doc.createdAt, audit: { db, userId: user.id, actor: user.login, repositoryId, subject: `${doc.repository} ${rel?.tag_name ?? releaseId}` } },
  );
});
