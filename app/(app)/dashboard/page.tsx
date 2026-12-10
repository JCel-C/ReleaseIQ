import { LiveDashboard } from "@/components/live/LiveDashboard";
import { DemoBanner } from "@/components/live/parts";
import { DashboardView } from "@/components/views/DashboardView";
import { liveContext } from "@/lib/live/page";
import { overview } from "@/lib/live/views";
import { redirect } from "next/navigation";
import { governanceSummary } from "@/lib/governance/store";

export const metadata = { title: "Dashboard · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, org, repositoryIds, scope } = await liveContext();
  if (!user) redirect("/demo"); // visitors browse the sample workspace
  if (!live && !org && user.isOwner && user.github_id > 0) redirect("/onboarding"); // signed up, no organisation yet
  if (user && live) return <LiveDashboard data={overview(db, user.id, new Date(), scope)} repositoryIds={repositoryIds} owner={owner} gov={governanceSummary(db, user.id, undefined, scope)} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <DashboardView />
    </>
  );
}
