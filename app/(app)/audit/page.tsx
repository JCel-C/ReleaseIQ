import { AuditView } from "@/components/governance/AuditView";
import { GovernanceSignIn } from "@/components/governance/SignInPrompt";
import { listAudit, verifyAuditChain } from "@/lib/governance/audit";
import { liveContext } from "@/lib/live/page";

export const metadata = { title: "Audit log · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ action?: string; q?: string }> }) {
  const { db, user, owner, scope } = await liveContext();
  if (!user) return <GovernanceSignIn owner={owner} title="Audit log" icon="history" signedIn={false} text="Every sign-in, repository connection, import, webhook, assessment, policy change, approval decision and document download is recorded here, hash-chained so tampering is detectable." />;
  const f = await searchParams;
  const filter = { action: f.action || undefined, q: f.q || undefined };
  return <AuditView events={listAudit(db, { userId: user.id, ...filter, repositoryIds: scope, limit: 300 })} verification={verifyAuditChain(db)} owner={owner} filter={filter} />;
}
