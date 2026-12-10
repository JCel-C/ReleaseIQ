import { METHODOLOGIES, summarizeMethodology } from "@/lib/methodology";
import { methodologiesFor } from "@/lib/methodology/custom";
import { DemoBanner } from "@/components/live/parts";
import { ServicesView } from "@/components/services/ServicesView";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { demoInventory, serviceInventory } from "@/lib/services";

export const metadata = { title: "Services · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, scope } = await liveContext();
  const inventory = user && live ? serviceInventory(db, user.id, new Date(), scope) : demoInventory();
  return (
    <>
      {inventory.mode === "demo" && <DemoBanner signedIn={!!user} />}
      <PageHeader
        crumbs={[{ label: owner }, { label: "Services" }]}
        title="Services"
        icon="server"
        subtitle={`Every service you ship, its release risk, open changes and what depends on it · ${inventory.totals.services} service${inventory.totals.services === 1 ? "" : "s"}`}
      />
      <ServicesView inventory={inventory} admin={!!user?.admin} methodologies={(user && live ? methodologiesFor(db, user.id) : METHODOLOGIES).map(summarizeMethodology)} />
    </>
  );
}
