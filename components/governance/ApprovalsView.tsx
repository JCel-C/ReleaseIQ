import Link from "next/link";
import type { GateStatus } from "@/lib/governance/policies";
import type { ApprovalRow } from "@/lib/governance/store";
import { RiskBadge } from "../release/badges";
import { PageHeader } from "../shell/PageHeader";
import { Card, CardHeader } from "../ui/primitives";
import { ago, DecisionBadge } from "../live/parts";
import { ApprovalActions } from "./actions";
import { ApprovalPill, GateBadge, WaitingFor } from "./parts";

export interface ApprovalGroup {
  key: string;
  href: string;
  repository: string;
  service: string;
  label: string;
  title: string | null;
  author: string | null;
  risk: number;
  level: "Low" | "Medium" | "High" | "Critical";
  decision: string;
  gate: GateStatus;
  rows: ApprovalRow[];
}

export function ApprovalsView({ pending, decided, owner, me, myRoles, holders }: { pending: ApprovalGroup[]; decided: (ApprovalRow & { repository: string })[]; owner: string; me: string; myRoles: string[]; holders: Record<string, string[]> }) {
  const count = pending.reduce((n, g) => n + g.rows.length, 0);
  const mine = pending.reduce((n, g) => n + g.rows.filter((r) => myRoles.includes(r.role)).length, 0);
  return (
    <>
      <PageHeader crumbs={[{ label: owner, href: "/dashboard" }, { label: "Governance" }, { label: "Approvals" }]} icon="users" title="Approvals" subtitle={`${count} pending across ${pending.length} change${pending.length === 1 ? "" : "s"}${mine !== count ? ` · ${mine} waiting for you` : ""} · requested automatically from each assessment · decisions are tied to the exact assessment you reviewed`} />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        {pending.length === 0 && (
          <Card className="p-8 text-center">
            <div className="text-[15px] font-medium text-slate-900">No approvals waiting</div>
            <p className="mt-1 text-[13px] text-slate-500">When a pull request is opened or a release is published, Release Steward requests the approvals its assessment calls for.</p>
          </Card>
        )}
        {pending.map((g) => (
          <Card key={g.key}>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
              <Link href={g.href} className="text-[14px] font-medium text-azure-700 hover:underline">{g.service} <span className="rounded bg-slate-100 px-1.5 py-px font-mono text-[12px] text-slate-600">{g.label}</span></Link>
              <span className="min-w-0 flex-1 truncate text-[12px] text-slate-500">{g.title ?? g.repository}{g.author ? ` · by ${g.author}` : ""}</span>
              <RiskBadge level={g.level} score={g.risk} />
              <DecisionBadge decision={g.decision} />
              <GateBadge status={g.gate} />
            </div>
            <ul className="divide-y divide-slate-100">
              {g.rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 px-5 py-3 md:flex-row md:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-slate-900">{r.role}</div>
                    <div className="text-[12px] text-slate-500">Required for {r.reason} · requested {ago(r.created_at)}</div>
                  </div>
                  {myRoles.includes(r.role) ? <ApprovalActions id={r.id} role={r.role} selfApproval={!!g.author && g.author.toLowerCase() === me.toLowerCase()} /> : <WaitingFor role={r.role} holders={holders[r.role]} />}
                </li>
              ))}
            </ul>
          </Card>
        ))}
        <Card>
          <CardHeader title="Recent decisions" icon="history" description="Approved, rejected and superseded requests" />
          {decided.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-400"><th className="px-5 py-2 font-medium">Change</th><th className="px-3 py-2 font-medium">Role</th><th className="px-3 py-2 font-medium">Decision</th><th className="px-3 py-2 font-medium">By</th><th className="px-3 py-2 font-medium">Comment</th><th className="px-5 py-2 font-medium">When</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {decided.map((r) => (
                    <tr key={r.id}>
                      <td className="px-5 py-2.5"><Link className="text-azure-700 hover:underline" href={r.subject_type === "pr" ? `/releases/pr-${r.repository_id}-${r.subject_ref}` : `/releases/live-${r.subject_ref}`}>{r.repository.split("/")[1]} <span className="font-mono text-[12px] text-slate-500">{r.subject_label}</span></Link></td>
                      <td className="px-3 py-2.5 text-slate-700">{r.role}</td>
                      <td className="px-3 py-2.5"><ApprovalPill status={r.status} /></td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-slate-600">{r.decided_by ?? "–"}</td>
                      <td className="max-w-[320px] truncate px-3 py-2.5 text-slate-500" title={r.comment ?? ""}>{r.comment ?? ""}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-[12px] text-slate-500">{ago(r.decided_at ?? r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-5 py-4 text-[13px] text-slate-500">No decisions yet.</p>
          )}
        </Card>
      </div>
    </>
  );
}
