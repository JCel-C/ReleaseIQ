import { DemoBanner } from "@/components/live/parts";
import { DashboardView } from "@/components/views/DashboardView";
import { currentUser } from "@/lib/server/session";

export const metadata = { title: "Demo · Release Steward" };
export const dynamic = "force-dynamic";

// The Contoso Bank sample workspace, open to everyone ("Try the demo" on the landing page).
export default async function Page() {
  const user = await currentUser().catch(() => null);
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <DashboardView />
    </>
  );
}
