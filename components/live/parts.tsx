import Link from "next/link";
import { cn, riskTone } from "@/lib/format";
import type { LiveItem } from "@/lib/live/views";
import { RiskBadge } from "../release/badges";
import { Icon } from "../ui/Icon";
import { Badge } from "../ui/primitives";
import type { GateStatus } from "@/lib/governance/policies";
import { GateBadge } from "../governance/parts";

const DECISION: Record<string, string> = {
  Approve: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  "Approve with conditions": "bg-amber-50 text-amber-800 ring-amber-600/20",
  Delay: "bg-orange-50 text-orange-800 ring-orange-600/20",
  Block: "bg-red-50 text-red-700 ring-red-600/20",
};

export function DecisionBadge({ decision }: { decision: string }) {
  return <Badge className={DECISION[decision] ?? "bg-slate-50 text-slate-600 ring-slate-300"}>{decision}</Badge>;
}

const STATUS: Record<string, string> = {
  "Open PR": "bg-azure-50 text-azure-700",
  Released: "bg-slate-100 text-slate-600",
  Succeeded: "bg-emerald-50 text-emerald-700",
  Merged: "bg-violet-50 text-violet-700",
  Closed: "bg-slate-100 text-slate-500",
  Hotfixed: "bg-orange-50 text-orange-700",
  "Rolled back": "bg-red-50 text-red-700",
  Incident: "bg-red-50 text-red-700",
  Degraded: "bg-amber-50 text-amber-700",
};
export function LiveStatus({ status }: { status: string }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[status] ?? "bg-slate-100 text-slate-600")}>{status}</span>;
}

export const ago = (iso: string, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

export function LiveTable({ items, compact = false, empty, gates }: { items: LiveItem[]; compact?: boolean; empty?: string; gates?: Record<string, GateStatus> }) {
  if (!items.length) return <p className="px-5 py-6 text-[13px] text-slate-500">{empty ?? "Nothing assessed yet."}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-slate-100 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            <th className="px-5 py-2.5 font-medium">Change</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 font-medium">Risk</th>
            <th className="px-3 py-2.5 font-medium">Recommendation</th>
            {gates && <th className="px-3 py-2.5 font-medium">Policy gate</th>}
            {!compact && <th className="px-3 py-2.5 font-medium">Top driver</th>}
            {!compact && <th className="px-3 py-2.5 font-medium">Author</th>}
            <th className="px-5 py-2.5 font-medium">Updated</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((r) => (
            <tr key={r.key} className="group transition-colors duration-150 hover:bg-azure-50/50">
              <td className="px-5 py-3">
                <Link href={r.href} className="block">
                  <div className="flex items-center gap-2">
                    <span className="whitespace-nowrap font-medium text-azure-700 group-hover:underline">{r.service}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-px font-mono text-[11px] text-slate-600">{r.label}</span>
                  </div>
                  <div className="mt-0.5 max-w-[420px] truncate text-[11px] text-slate-400">{r.title ?? r.repository}</div>
                </Link>
              </td>
              <td className="px-3 py-3"><LiveStatus status={r.status} /></td>
              <td className="px-3 py-3">
                <div className="flex items-center gap-2">
                  <RiskBadge level={r.level} score={r.risk} />
                  <div className="hidden h-1 w-14 overflow-hidden rounded-full bg-slate-100 xl:block">
                    <div className="h-full rounded-full" style={{ width: `${r.risk}%`, background: riskTone[r.level].hex }} />
                  </div>
                </div>
              </td>
              <td className="px-3 py-3"><DecisionBadge decision={r.decision} />{r.conditions > 0 && <span className="ml-1.5 text-[11px] text-slate-400">{r.conditions} conditions</span>}</td>
              {gates && <td className="px-3 py-3">{gates[r.key] ? <GateBadge status={gates[r.key]} /> : <span className="text-[11px] text-slate-400">Outside window</span>}</td>}
              {!compact && <td className="max-w-[220px] truncate px-3 py-3 text-slate-600">{r.driver ?? "None"}</td>}
              {!compact && <td className="px-3 py-3 font-mono text-[12px] text-slate-500">{r.author ?? "unknown"}</td>}
              <td className="whitespace-nowrap px-5 py-3 text-[12px] text-slate-500">{ago(r.at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Shown above demo screens when there is no live data to show. */
export function DemoBanner({ signedIn }: { signedIn: boolean }) {
  return (
    <div className="mx-auto max-w-[1440px] px-6 pt-4">
      <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-azure-50 via-white to-iq-50/70 px-4 py-2.5 text-[13px] text-azure-900 shadow-[0_8px_24px_-20px_rgba(11,31,58,0.4)] ring-1 ring-inset ring-azure-200">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-azure-600 text-white shadow-sm"><Icon name="flag" className="h-3.5 w-3.5" /></span>
        <span className="flex-1">
          You're looking at <strong>demo data</strong> (Contoso Bank). {signedIn ? "Connect a repository" : "Sign in with GitHub and connect a repository"} to see your own releases and pull requests scored live.
        </span>
        <Link href="/connect" className="group inline-flex items-center gap-1 whitespace-nowrap font-semibold text-azure-700 hover:text-azure-900">Connect GitHub<Icon name="arrowRight" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></Link>
      </div>
    </div>
  );
}
