import { GovernanceSignIn } from "@/components/governance/SignInPrompt";
import { OrganisationView } from "@/components/org/OrganisationView";
import { PageHeader } from "@/components/shell/PageHeader";
import { liveContext } from "@/lib/live/page";
import { PLANS } from "@/lib/org";

export const metadata = { title: "Organisation · ReleaseIQ" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { user, org, orgStatus, owner } = await liveContext();
  if (!user || !org || !orgStatus)
    return <GovernanceSignIn owner={owner} title="Organisation" icon="settings" signedIn={!!user} text="Your organisation's name, plan, usage and free trial. Sign up to create your organisation, or ask your admin to add you." />;
  return (
    <>
      <PageHeader crumbs={[{ label: owner, href: "/dashboard" }, { label: "Settings" }, { label: "Organisation" }]} icon="settings" title={org.name} subtitle={`${orgStatus.plan.name} plan · ${orgStatus.usage.repositories} repositor${orgStatus.usage.repositories === 1 ? "y" : "ies"} · ${orgStatus.usage.members} ${orgStatus.usage.members === 1 ? "person" : "people"}`} />
      <OrganisationView org={org} state={orgStatus} plans={PLANS} admin={user.admin} />
    </>
  );
}
