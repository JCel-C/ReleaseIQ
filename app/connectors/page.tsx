import { ConnectorsView } from "@/components/connectors/ConnectorsView";
import { DemoBanner } from "@/components/live/parts";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { listConnectors } from "@/lib/workitems/connectors";

export const metadata = { title: "Connectors · ReleaseIQ" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner } = await liveContext();
  const connectors = user && live ? listConnectors(db, user.id) : [];
  return (
    <>
      {!live && <DemoBanner signedIn={!!user} />}
      <PageHeader crumbs={[{ label: owner, href: "/" }, { label: "Inventory" }, { label: "Connectors" }]} icon="database" title="Connectors" subtitle="Link releases and pull requests to the epics, features, stories, tasks and bugs they deliver, in Jira or Azure DevOps" />
      <ConnectorsView connectors={connectors} admin={!!user?.admin} demo={!live} />
    </>
  );
}
