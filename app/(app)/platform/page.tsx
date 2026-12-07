import { notFound } from "next/navigation";
import { PlatformConsole } from "@/components/org/PlatformConsole";
import { PageHeader } from "@/components/shell/PageHeader";
import { Backups } from "@/components/org/Backups";
import { Monitoring } from "@/components/org/Monitoring";
import { monitoringStatus } from "@/lib/monitoring";
import { DemoRequests } from "@/components/org/DemoRequests";
import { backupStatus } from "@/lib/backup";
import { getDb } from "@/lib/db";
import { isWorkEmail, listDemoRequests } from "@/lib/demoRequests";
import { isPlatformAdmin, listOrgs, PLANS } from "@/lib/org";
import { currentViewer } from "@/lib/server/session";

export const metadata = { title: "Platform console · ReleaseIQ" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await currentViewer().catch(() => null);
  if (!user || !isPlatformAdmin(user.login)) notFound();
  const orgs = listOrgs(getDb());
  const requests = orgs.filter((o) => o.requestedPlan).length;
  const demos = listDemoRequests(getDb()).map((r) => ({ ...r, workEmail: isWorkEmail(r.email) }));
  const openDemos = demos.filter((d) => d.status === "new").length;
  return (
    <>
      <PageHeader crumbs={[{ label: "ReleaseIQ" }, { label: "Platform console" }]} icon="server" title="Platform console" subtitle={`${orgs.length} organisation${orgs.length === 1 ? "" : "s"} · ${orgs.filter((o) => o.plan === "trial" && !o.state.trialEnded).length} on trial · ${requests} plan request${requests === 1 ? "" : "s"} · ${openDemos} new demo request${openDemos === 1 ? "" : "s"}`} />
      <Monitoring status={monitoringStatus(getDb())} />
      <Backups status={backupStatus()} />
      <DemoRequests requests={demos} />
      <PlatformConsole orgs={orgs} plans={PLANS.map((p) => ({ id: p.id, name: p.name }))} />
    </>
  );
}
