import type { ReactNode } from "react";
import { POLICIES, type PolicySetting } from "@/lib/governance/policies";
import type { GovernanceSummary } from "@/lib/governance/store";
import { PageHeader } from "../shell/PageHeader";
import { Badge, Card, CardHeader } from "../ui/primitives";
import { PolicyEditor } from "./actions";
import { GateBadge } from "./parts";

const CATS = ["Risk", "Approvals", "Change control", "Operational"] as const;
const MODE_BADGE: Record<string, string> = { block: "bg-red-50 text-red-700 ring-red-600/20", warn: "bg-amber-50 text-amber-800 ring-amber-600/20", off: "bg-slate-50 text-slate-500 ring-slate-300" };

export function PoliciesView({ settings, summary, owner, editable, methodology }: { settings: PolicySetting[]; summary: GovernanceSummary | null; owner: string; editable: boolean; methodology?: ReactNode }) {
  const by = new Map(settings.map((s) => [s.key, s]));
  return (
    <>
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "Governance" }, { label: "Policies" }]}
        icon="shield"
        title="Policies"
        subtitle="Release rules checked against every open pull request and recent release. Block stops the release; Warn flags it."
      />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        {summary && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(["Compliant", "Needs action", "Blocked"] as const).map((g) => (
              <Card key={g} className="flex items-center justify-between p-4">
                <div>
                  <div className="text-[12px] font-medium text-slate-500">Changes {g.toLowerCase()}</div>
                  <div className="mt-1 text-[26px] font-semibold tabular-nums text-slate-900">{summary.gates[g]}</div>
                </div>
                <GateBadge status={g} />
              </Card>
            ))}
          </div>
        )}
        {methodology}
        {CATS.map((cat) => (
          <Card key={cat}>
            <CardHeader title={cat} />
            <ul className="divide-y divide-slate-100">
              {POLICIES.filter((p) => p.category === cat).map((p) => {
                const s = by.get(p.key)!;
                const v = summary?.violations[p.key];
                return (
                  <li key={p.key} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-medium text-slate-900">{p.name}</span>
                        {!editable && <Badge className={MODE_BADGE[s.mode]}>{s.mode}</Badge>}
                        {v && v.blocked > 0 && <Badge className="bg-red-50 text-red-700 ring-red-600/20">blocking {v.blocked}</Badge>}
                        {v && v.warning > 0 && <Badge className="bg-amber-50 text-amber-800 ring-amber-600/20">warning on {v.warning}</Badge>}
                        {v && v.action > 0 && <Badge className="bg-azure-50 text-azure-700 ring-azure-600/20">action on {v.action}</Badge>}
                      </div>
                      <p className="mt-0.5 text-[12px] text-slate-500">{p.description}</p>
                    </div>
                    {editable ? <PolicyEditor policyKey={p.key} mode={s.mode} params={s.params} defs={p.params} /> : p.params.length > 0 && <span className="text-[12px] text-slate-500">{p.params.map((x) => `${x.label}: ${s.params[x.key]}${x.unit ?? ""}`).join(" · ")}</span>}
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
        <p className="text-[12px] text-slate-400">Every change to a policy is recorded in the audit log. Results also appear on each release, in the PR review comment, the CAB packet and the audit evidence pack.</p>
      </div>
    </>
  );
}
