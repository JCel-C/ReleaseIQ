import { LiveDashboard } from "@/components/live/LiveDashboard";
import { DemoBanner } from "@/components/live/parts";
import { DashboardView } from "@/components/views/DashboardView";
import { liveContext } from "@/lib/live/page";
import { overview } from "@/lib/live/views";
import { governanceSummary } from "@/lib/governance/store";

export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, repositoryIds, scope } = await liveContext();
  if (user && live) return <LiveDashboard data={overview(db, user.id, new Date(), scope)} repositoryIds={repositoryIds} owner={owner} gov={governanceSummary(db, user.id, undefined, scope)} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <DashboardView />
    </>
  );
}
