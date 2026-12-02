import { ConnectorsView } from "@/components/connectors/ConnectorsView";
import { DemoBanner } from "@/components/live/parts";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { listConnectors } from "@/lib/workitems/connectors";
import { PipelineConnectors } from "@/components/connectors/PipelineConnectors";
import { AWS_READ_POLICY } from "@/lib/pipelines/providers";
import { listPipelineConnectors } from "@/lib/pipelines/store";

export const metadata = { title: "Connectors · ReleaseIQ" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner } = await liveContext();
  const connectors = user && live ? listConnectors(db, user.id) : [];
  const pipelines = user && live ? listPipelineConnectors(db, user.id) : [];
  return (
    <>
      {!live && <DemoBanner signedIn={!!user} />}
      <PageHeader crumbs={[{ label: owner, href: "/dashboard" }, { label: "Inventory" }, { label: "Connectors" }]} icon="database" title="Connectors" subtitle="Link releases and pull requests to the work they deliver (Jira, Azure DevOps) and the pipelines that built and deployed them (GitHub Actions, AWS, Azure Pipelines, Jenkins, GitLab CI)" />
      <ConnectorsView connectors={connectors} admin={!!user?.admin} demo={!live} />
      <div className="mx-auto max-w-[1100px] px-4 pb-8 sm:px-6">
        <PipelineConnectors connectors={pipelines} admin={!!user?.admin} demo={!live} awsPolicy={JSON.stringify(AWS_READ_POLICY, null, 2)} />
      </div>
    </>
  );
}
