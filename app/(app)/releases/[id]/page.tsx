import { notFound } from "next/navigation";
import { LiveReleaseDetail } from "@/components/live/LiveReleaseDetail";
import { ReleaseDetailView } from "@/components/views/ReleaseDetailView";
import { getRelease } from "@/lib/data";
import { loadAssessmentDocument } from "@/lib/engine";
import { liveContext } from "@/lib/live/page";
import { liveDetail } from "@/lib/live/views";
import { similarForRelease } from "@/lib/memory/store";
import { governanceFor, syncApprovals } from "@/lib/governance/store";
import { listReviews } from "@/lib/deployments";
import { roleHolders } from "@/lib/team";
import { liveInsights } from "@/lib/live/insights";

// Live slugs read the session cookie, so this page renders per request like every other
// signed-in page. (Pre-rendering the demo ids made the route static, and live ids then
// failed with "Page changed from static to dynamic at runtime".)
export const dynamic = "force-dynamic";

const isLive = (id: string) => /^(live-\d+|pr-\d+-\d+)$/.test(id);

async function resolve(id: string) {
  const { db, user } = await liveContext();
  if (!user) return null;
  const d = liveDetail(db, user.id, id, (repoId, releaseId) => loadAssessmentDocument(db, repoId, releaseId));
  if (!d) return null;
  const similar = d.kind === "release" && d.releaseId ? similarForRelease(db, user.id, d.releaseId, 5) : null;
  syncApprovals(db, user.id);
  const governance = governanceFor(db, user.id, { type: d.kind, repositoryId: d.repositoryId, ref: d.kind === "pr" ? d.prNumber! : d.releaseId!, author: d.author, assessment: d.assessment });
  return { d, similar, governance, me: user.login, myRoles: user.roles, holders: roleHolders(db, user.id), insights: liveInsights(db, user.id, d, governance, similar), admin: user.admin, deployments: listReviews(db, user.id, { limit: 5, subject: { type: d.kind, repositoryId: d.repositoryId, ref: d.kind === "pr" ? d.prNumber! : d.releaseId! } }) };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if (isLive(id)) {
    const r = await resolve(id);
    return { title: r ? `${r.d.service} ${r.d.kind === "pr" ? `PR #${r.d.prNumber}` : r.d.assessment.tagName} · Release Steward` : "Release · Release Steward" };
  }
  const r = getRelease(id);
  return { title: r ? `${r.name} ${r.version} · Release Steward` : "Release · Release Steward" };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if (isLive(id)) {
    const r = await resolve(id);
    if (!r) notFound();
    return <LiveReleaseDetail d={r.d} similar={r.similar} governance={r.governance} me={r.me} myRoles={r.myRoles} holders={r.holders} insights={r.insights} admin={r.admin} deployments={r.deployments} />;
  }
  const release = getRelease(id);
  if (!release) notFound();
  return <ReleaseDetailView release={release} />;
}
