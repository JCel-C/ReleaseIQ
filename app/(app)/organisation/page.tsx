import { contactConfig } from "@/lib/contact";
import { GovernanceSignIn } from "@/components/governance/SignInPrompt";
import { AiSettings } from "@/components/org/AiSettings";
import { DeploymentProtection } from "@/components/org/DeploymentProtection";
import { getProtection, listReviews } from "@/lib/deployments";
import { appConfig } from "@/lib/github/app";
import { DataRights } from "@/components/org/DataRights";
import { OrganisationView } from "@/components/org/OrganisationView";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { billingState } from "@/lib/billing";
import { PLANS } from "@/lib/org";
import { DELETION_GRACE_DAYS } from "@/lib/privacy";
import { aiState } from "@/lib/assistant";

export const metadata = { title: "Organisation · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const { user, org, orgStatus, owner, db } = await liveContext();
  if (!user || !org || !orgStatus)
    return <GovernanceSignIn owner={owner} title="Organisation" icon="settings" signedIn={!!user} text="Your organisation's name, plan, usage and free trial. Sign up to create your organisation, or ask your admin to add you." />;
  const billing = await billingState(db, user.id);
  const { billing: returned } = await searchParams;
  return (
    <>
      <PageHeader crumbs={[{ label: owner, href: "/dashboard" }, { label: "Settings" }, { label: "Organisation" }]} icon="settings" title={org.name} subtitle={`${orgStatus.plan.name} plan · ${orgStatus.usage.repositories} repositor${orgStatus.usage.repositories === 1 ? "y" : "ies"} · ${orgStatus.usage.members} ${orgStatus.usage.members === 1 ? "person" : "people"}`} />
      <OrganisationView org={org} state={orgStatus} plans={PLANS} admin={user.admin} billing={billing} returned={returned === "success" || returned === "cancelled" ? returned : null} billingEmail={contactConfig().billing} />
      <div className="mx-auto max-w-[1100px] space-y-5 px-4 pb-6 sm:px-6">
        <AiSettings state={aiState(db, user.id)} admin={user.admin} />
        <DeploymentProtection settings={getProtection(db, user.id)} reviews={listReviews(db, user.id, { limit: 10 })} appConfigured={appConfig().configured} appSlug={appConfig().slug || null} admin={user.admin} />
        <DataRights orgName={org.name} admin={user.admin} owner={user.isOwner} deletionAt={orgStatus.deletionScheduledFor} graceDays={DELETION_GRACE_DAYS} />
      </div>
    </>
  );
}
