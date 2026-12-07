import { GovernanceSignIn } from "@/components/governance/SignInPrompt";
import { DataRights } from "@/components/org/DataRights";
import { OrganisationView } from "@/components/org/OrganisationView";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { billingState } from "@/lib/billing";
import { PLANS } from "@/lib/org";
import { DELETION_GRACE_DAYS } from "@/lib/privacy";

export const metadata = { title: "Organisation · ReleaseIQ" };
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
      <OrganisationView org={org} state={orgStatus} plans={PLANS} admin={user.admin} billing={billing} returned={returned === "success" || returned === "cancelled" ? returned : null} />
      <div className="mx-auto max-w-[1100px] px-4 pb-6 sm:px-6">
        <DataRights orgName={org.name} admin={user.admin} owner={user.isOwner} deletionAt={orgStatus.deletionScheduledFor} graceDays={DELETION_GRACE_DAYS} />
      </div>
    </>
  );
}
