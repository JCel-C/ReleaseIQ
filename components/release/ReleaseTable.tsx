import Link from "next/link";
import { analyze } from "@/lib/ai";
import { riskTone } from "@/lib/format";
import type { Release } from "@/lib/types";
import { Avatar } from "../ui/primitives";
import { RecommendationBadge, RiskBadge, StatusBadge } from "./badges";

export function ReleaseTable({ releases, compact = false }: { releases: Release[]; compact?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-slate-100 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            <th className="px-5 py-2.5 font-medium">Release</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 font-medium">Risk</th>
            <th className="px-3 py-2.5 font-medium">AI recommendation</th>
            {!compact && <th className="px-3 py-2.5 font-medium">Gates</th>}
            {!compact && <th className="px-3 py-2.5 font-medium">Owner</th>}
            <th className="px-5 py-2.5 font-medium">Scheduled</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {releases.map((r) => {
            const a = analyze(r);
            const passed = r.policyChecks.filter((c) => c.status === "pass").length;
            return (
              <tr key={r.id} className="group hover:bg-slate-50/80">
                <td className="px-5 py-3">
                  <Link href={`/releases/${r.id}`} className="block">
                    <div className="flex items-center gap-2">
                      <span className="whitespace-nowrap font-medium text-azure-700 group-hover:underline">{r.name}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-px font-mono text-[11px] text-slate-600">{r.version}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] text-slate-400">
                      <span className="font-mono">{r.service}</span>·<span>{r.environment}</span>
                    </div>
                  </Link>
                </td>
                <td className="px-3 py-3"><StatusBadge status={r.status} /></td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2">
                    <RiskBadge level={a.risk.level} score={a.risk.score} />
                    <div className="hidden h-1 w-14 overflow-hidden rounded-full bg-slate-100 xl:block">
                      <div className="h-full rounded-full" style={{ width: `${a.risk.score}%`, background: riskTone[a.risk.level].hex }} />
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3"><RecommendationBadge rec={a.recommendation} /></td>
                {!compact && (
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-1.5">
                      <div className="flex gap-0.5">
                        {r.policyChecks.map((c) => (
                          <span key={c.id} title={c.name} className={`h-3 w-1.5 rounded-sm ${c.status === "pass" ? "bg-emerald-400" : c.status === "warn" ? "bg-amber-400" : "bg-red-500"}`} />
                        ))}
                      </div>
                      <span className="text-[11px] tabular-nums text-slate-500">{passed}/{r.policyChecks.length}</span>
                    </div>
                  </td>
                )}
                {!compact && (
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2 whitespace-nowrap text-slate-600">
                      <Avatar initials={r.owner.initials} />
                      {r.owner.name}
                    </div>
                  </td>
                )}
                <td className="whitespace-nowrap px-5 py-3 text-slate-500">{compact ? r.scheduledFor.split(" · ")[0] : r.scheduledFor.replace(" SAST", "")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
