import { LiveDashboard } from "@/components/live/LiveDashboard";
import { DemoBanner } from "@/components/live/parts";
import { DashboardView } from "@/components/views/DashboardView";
import { liveContext } from "@/lib/live/page";
import { overview } from "@/lib/live/views";
import { governanceSummary } from "@/lib/governance/store";

export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, repositoryIds } = await liveContext();
  if (user && live) return <LiveDashboard data={overview(db, user.id)} repositoryIds={repositoryIds} owner={owner} gov={governanceSummary(db, user.id)} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <DashboardView />
    </>
  );
}
