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
import { missingLegalDetails } from "@/lib/legal";
import Link from "next/link";
import { Deletions } from "@/components/org/Deletions";
import { listDeletions } from "@/lib/privacy";
import { PlatformOverview } from "@/components/org/PlatformOverview";
import { overviewInputs, repositoriesByOwner, summarizeOverview } from "@/lib/platformOverview";
import { priceList } from "@/lib/billing";
import { stripeConfig } from "@/lib/billing/stripe";
import { hostingOf, howToSet } from "@/lib/hosting";
import { platformMailStatus } from "@/lib/platformMail";
import { contactConfig } from "@/lib/contact";

export const metadata = { title: "Platform console · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await currentViewer().catch(() => null);
  if (!user || !isPlatformAdmin(user.login)) notFound();
  const now = new Date();
  const hosting = hostingOf();
  const orgs = listOrgs(getDb(), now);
  const stripe = stripeConfig();
  const prices = stripe.configured ? await priceList().catch(() => []) : [];
  const overview = summarizeOverview(orgs, overviewInputs(getDb(), now), prices, now);
  const repos = Object.fromEntries(repositoriesByOwner(getDb(), now));
  const requests = orgs.filter((o) => o.requestedPlan).length;
  const demos = listDemoRequests(getDb()).map((r) => ({ ...r, workEmail: isWorkEmail(r.email) }));
  const missingLegal = missingLegalDetails();
  const openDemos = demos.filter((d) => d.status === "new").length;
  return (
    <>
      <PageHeader crumbs={[{ label: "Release Steward" }, { label: "Platform console" }]} icon="server" title="Platform console" subtitle={`${orgs.length} organisation${orgs.length === 1 ? "" : "s"} · ${orgs.filter((o) => o.plan === "trial" && !o.state.trialEnded).length} on trial · ${requests} plan request${requests === 1 ? "" : "s"} · ${openDemos} new demo request${openDemos === 1 ? "" : "s"}`} />
      {missingLegal.length > 0 && (
        <div className="mx-auto max-w-[1200px] px-4 pt-5 sm:px-6">
          <p className="rounded-2xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900 ring-1 ring-inset ring-amber-200">
            <strong>Legal pages need your company details.</strong> {howToSet(missingLegal.join(", "), hosting)}. Have counsel review the <Link href="/legal/terms" className="underline">documents</Link> before relying on them.
          </p>
        </div>
      )}
      <PlatformOverview overview={overview} billingEnabled={stripe.configured} />
      <Monitoring status={monitoringStatus(getDb())} hosting={hosting} />
      <Backups status={backupStatus()} hosting={hosting} />
      <Deletions rows={listDeletions(getDb(), 20)} />
      <DemoRequests requests={demos} mail={{ ...platformMailStatus(), notifyTo: contactConfig().hello, hint: howToSet("MAIL_TENANT_ID, MAIL_CLIENT_ID and MAIL_CLIENT_SECRET (see docs/DEMO_REQUESTS.md)", hosting) }} />
      <PlatformConsole orgs={orgs} plans={PLANS.map((p) => ({ id: p.id, name: p.name }))} repos={repos} />
    </>
  );
}
