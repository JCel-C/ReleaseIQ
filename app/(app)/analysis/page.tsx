import { LiveAnalysis } from "@/components/live/LiveAnalysis";
import { DemoBanner } from "@/components/live/parts";
import { AnalysisView } from "@/components/views/AnalysisView";
import { analysisFor } from "@/lib/live/analysis";
import { liveContext } from "@/lib/live/page";

export const metadata = { title: "AI Analysis · Release Steward" };
// Reads the session and the latest assessments on every request; the live provider calls
// router.refresh() when a change is scored, synced or approved, so the page stays current.
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const { db, user, live, owner, repositoryIds, scope } = await liveContext();

  if (!user || !live)
    return (
      <>
        <DemoBanner signedIn={!!user} />
        <AnalysisView key={id} initialId={id} />
      </>
    );

  const { queue, sel } = analysisFor(db, user.id, id, 15, scope);
  return <LiveAnalysis queue={queue} sel={sel} owner={owner} repositoryIds={repositoryIds} admin={user.admin} />;
}
