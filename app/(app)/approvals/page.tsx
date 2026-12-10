import { ApprovalsView, type ApprovalGroup } from "@/components/governance/ApprovalsView";
import { GovernanceSignIn } from "@/components/governance/SignInPrompt";
import { type ApprovalRow, governanceFor, getPolicySettings, listSubjects, syncApprovals } from "@/lib/governance/store";
import { liveContext } from "@/lib/live/page";
import { roleHolders } from "@/lib/team";

export const metadata = { title: "Approvals · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { db, user, live, owner, scope } = await liveContext();
  if (!user || !live) return <GovernanceSignIn owner={owner} title="Approvals" icon="users" signedIn={!!user} text="Approval requests are created automatically for every pull request and release, one per role the assessment calls for (Security, DBA, Platform/SRE, CAB…). Connect a repository to start." />;
  syncApprovals(db, user.id);
  const settings = getPolicySettings(db, user.id);
  const groups: ApprovalGroup[] = [];
  for (const s of listSubjects(db, user.id, { repos: scope })) {
    const g = governanceFor(db, user.id, s, settings);
    const rows = g.approvals.filter((r) => r.status === "pending" && r.input_hash === s.assessment.inputHash);
    if (!rows.length) continue;
    groups.push({
      key: `${s.type}-${s.repositoryId}-${s.ref}`,
      href: s.href,
      repository: s.repository,
      service: s.service,
      label: s.label,
      title: s.type === "pr" ? ((db.prepare("SELECT title FROM pr_assessments WHERE repository_id = ? AND number = ?").get(s.repositoryId, s.ref) as unknown as { title: string } | undefined)?.title ?? null) : null,
      author: s.author,
      risk: s.assessment.risk.score,
      level: s.assessment.risk.level,
      decision: s.assessment.recommendation.decision,
      gate: g.gate.status,
      rows,
    });
  }
  groups.sort((a, b) => b.risk - a.risk);
  const decided = db
    .prepare(`SELECT a.*, r.full_name AS repository FROM approvals a JOIN repositories r ON r.id = a.repository_id WHERE a.user_id = ?${scope ? ` AND a.repository_id IN (${scope.map(() => "?").join(",")})` : ""} AND a.status <> 'pending' ORDER BY COALESCE(a.decided_at, a.created_at) DESC LIMIT 50`)
    .all(user.id, ...(scope ?? [])) as unknown as (ApprovalRow & { repository: string })[];
  return <ApprovalsView pending={groups} decided={decided} owner={owner} me={user.login} myRoles={user.roles} holders={roleHolders(db, user.id)} />;
}
