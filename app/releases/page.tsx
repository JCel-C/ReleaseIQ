import { LiveReleases } from "@/components/live/LiveReleases";
import { DemoBanner } from "@/components/live/parts";
import { ReleasesView } from "@/components/views/ReleasesView";
import { liveContext } from "@/lib/live/page";
import { overview, prItems, releaseItems } from "@/lib/live/views";
import { governanceSummary } from "@/lib/governance/store";

export const metadata = { title: "Releases · ReleaseIQ" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, repositoryIds } = await liveContext();
  if (user && live) return <LiveReleases prs={prItems(db, user.id)} releases={releaseItems(db, user.id)} owner={owner} repositoryIds={repositoryIds} lastActivityAt={overview(db, user.id).lastActivityAt} gates={governanceSummary(db, user.id).byKey} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <ReleasesView />
    </>
  );
}
