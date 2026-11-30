import { cn } from "@/lib/format";
import type { GateStatus, PolicyOutcome } from "@/lib/governance/policies";
import { Icon } from "../ui/Icon";

const GATE: Record<GateStatus, { cls: string; icon: "check" | "alert" | "block" }> = {
  Compliant: { cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/20", icon: "check" },
  "Needs action": { cls: "bg-amber-50 text-amber-800 ring-amber-600/20", icon: "alert" },
  Blocked: { cls: "bg-red-50 text-red-700 ring-red-600/20", icon: "block" },
};

export function GateBadge({ status, className }: { status: GateStatus; className?: string }) {
  const g = GATE[status];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", g.cls, className)}>
      <Icon name={g.icon} className="h-3 w-3" strokeWidth={2.4} />
      {status}
    </span>
  );
}

const OUT: Record<PolicyOutcome, { label: string; cls: string }> = {
  pass: { label: "Pass", cls: "bg-emerald-50 text-emerald-700" },
  blocked: { label: "Blocked", cls: "bg-red-50 text-red-700" },
  warning: { label: "Warning", cls: "bg-amber-50 text-amber-800" },
  action: { label: "Action needed", cls: "bg-azure-50 text-azure-700" },
  na: { label: "n/a", cls: "bg-slate-100 text-slate-500" },
  off: { label: "Off", cls: "bg-slate-100 text-slate-400" },
};
export function OutcomePill({ outcome }: { outcome: PolicyOutcome }) {
  const o = OUT[outcome];
  return <span className={cn("inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium", o.cls)}>{o.label}</span>;
}

const APPROVAL: Record<string, string> = {
  pending: "bg-slate-100 text-slate-600",
  approved: "bg-emerald-50 text-emerald-700",
  rejected: "bg-red-50 text-red-700",
  superseded: "bg-slate-50 text-slate-400 line-through",
};
export function ApprovalPill({ status }: { status: string }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium capitalize", APPROVAL[status] ?? APPROVAL.pending)}>{status}</span>;
}

/** Shown instead of Approve / Reject when the viewer doesn't hold the role being asked for. */
export function WaitingFor({ role, holders }: { role: string; holders?: string[] }) {
  return (
    <p className="text-[12px] text-slate-500">
      {holders?.length ? <>Waiting for {holders.join(", ")} ({role})</> : <>Nobody on the team holds the {role} role yet. A workspace admin can assign it on the <a href="/team" className="font-medium text-azure-700 hover:underline">Team</a> page.</>}
    </p>
  );
}
