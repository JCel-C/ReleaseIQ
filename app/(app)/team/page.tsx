import { GovernanceSignIn } from "@/components/governance/SignInPrompt";
import { PageHeader } from "@/components/shell/PageHeader";
import { TeamView } from "@/components/team/TeamView";
import { liveContext } from "@/lib/live/page";
import { getEntraSettings, msRedirectUri } from "@/lib/entra/store";
import { githubConfig } from "@/lib/server/config";
import { APPROVAL_ROLES, listTeam } from "@/lib/team";

export const metadata = { title: "Team · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner } = await liveContext();
  if (!user || !live)
    return <GovernanceSignIn owner={owner} title="Team" icon="users" signedIn={!!user} text="Add the people who approve releases and give each one their roles: Engineering lead, Security, DBA, CAB and so on. People are confirmed in your Microsoft Entra directory and emailed their role, or added by GitHub username; each can only approve for the roles they hold. Connect a repository first." />;
  const members = listTeam(db, user.id);
  return (
    <>
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "Governance" }, { label: "Team" }]}
        icon="users"
        title="Team"
        subtitle={`${members.length} ${members.length === 1 ? "person" : "people"} · each person can only approve for the roles they hold · people sign in with Microsoft or GitHub`}
      />
      <TeamView members={members} roles={[...APPROVAL_ROLES]} me={{ login: user.login, admin: user.admin, isOwner: user.isOwner }} entra={getEntraSettings(db, user.id)} redirectUri={msRedirectUri(githubConfig().appUrl)} />
    </>
  );
}
