import { LiveAnalytics } from "@/components/live/LiveAnalytics";
import { DemoBanner } from "@/components/live/parts";
import { AnalyticsView } from "@/components/views/AnalyticsView";
import { liveContext } from "@/lib/live/page";
import { analytics, overview } from "@/lib/live/views";

export const metadata = { title: "Analytics · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, scope } = await liveContext();
  if (user && live) return <LiveAnalytics data={analytics(db, user.id, new Date(), scope)} owner={owner} lastActivityAt={overview(db, user.id, new Date(), scope).lastActivityAt} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <AnalyticsView />
    </>
  );
}
