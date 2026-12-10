import { DemoBanner } from "@/components/live/parts";
import { ReadinessView, type ReadinessData } from "@/components/readiness/ReadinessView";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { listPlans, readinessFor } from "@/lib/readiness";
import { DEMO_PLANS, demoReadiness } from "@/lib/readiness/demo";
import { listConnectors } from "@/lib/workitems/connectors";

export const metadata = { title: "Release readiness · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const { plan } = await searchParams;
  const { db, user, live, owner, scope } = await liveContext();
  let data: ReadinessData;
  if (user && live) {
    const plans = listPlans(db, user.id);
    const id = plan && plans.some((p) => p.id === plan) ? plan : plans[0]?.id;
    data = { mode: "live", plans, selected: id ? readinessFor(db, user.id, id, { scope }) : null, connectors: listConnectors(db, user.id).map((c) => c.kind), admin: !!user.admin };
  } else {
    data = { mode: "demo", plans: DEMO_PLANS, selected: demoReadiness(plan), connectors: ["jira", "azure"], admin: false };
  }
  return (
    <>
      {data.mode === "demo" && <DemoBanner signedIn={!!user} />}
      <PageHeader
        crumbs={[{ label: owner }, { label: "Release readiness" }]}
        title="Release readiness"
        icon="calendar"
        subtitle="Each sprint and fix version from Jira and Azure DevOps, with the risk, gates, approvals and tests of the changes that carry its work"
      />
      <ReadinessView data={data} />
    </>
  );
}
