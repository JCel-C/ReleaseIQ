import { LiveReleases } from "@/components/live/LiveReleases";
import { DemoBanner } from "@/components/live/parts";
import { ReleasesView } from "@/components/views/ReleasesView";
import { liveContext } from "@/lib/live/page";
import { overview, prItems, releaseItems } from "@/lib/live/views";
import { governanceSummary } from "@/lib/governance/store";

export const metadata = { title: "Releases · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, repositoryIds, scope } = await liveContext();
  if (user && live) return <LiveReleases prs={prItems(db, user.id, "open", scope)} releases={releaseItems(db, user.id, 200, scope)} owner={owner} repositoryIds={repositoryIds} lastActivityAt={overview(db, user.id, new Date(), scope).lastActivityAt} gates={governanceSummary(db, user.id, undefined, scope).byKey} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <ReleasesView />
    </>
  );
}
