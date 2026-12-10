import { summarizeMethodology } from "@/lib/methodology";
import { methodologiesFor } from "@/lib/methodology/custom";
import { DemoBanner } from "@/components/live/parts";
import { PoliciesView } from "@/components/governance/PoliciesView";
import { defaultSettings } from "@/lib/governance/policies";
import { getPolicySettings, governanceSummary } from "@/lib/governance/store";
import { liveContext } from "@/lib/live/page";
import { MethodologyPicker } from "@/components/methodology/MethodologyPicker";
import { getSettings } from "@/lib/workspace";

export const metadata = { title: "Policies · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner } = await liveContext();
  if (user && live)
    return <PoliciesView settings={getPolicySettings(db, user.id)} summary={governanceSummary(db, user.id)} owner={owner} editable={user.admin} methodology={<MethodologyPicker current={getSettings(db, user.id).defaultMethodology} admin={user.admin} methodologies={methodologiesFor(db, user.id).map(summarizeMethodology)} />} />;
  return (
    <>
      <DemoBanner signedIn={!!user} />
      <PoliciesView settings={defaultSettings()} summary={null} owner={owner} editable={false} />
    </>
  );
}
