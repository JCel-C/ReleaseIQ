import type { AnalyticsData } from "@/lib/live/views";
import { BarList } from "../charts/BarList";
import { Legend, LineChart } from "../charts/LineChart";
import { StackedBars } from "../charts/StackedBars";
import { PageHeader } from "../shell/PageHeader";
import { Card, CardHeader } from "../ui/primitives";
import { UpdatedAgo } from "./LiveProvider";

const DECISION_COLORS: Record<string, string> = { Approve: "#059669", "Approve with conditions": "#d97706", Delay: "#ea580c", Block: "#dc2626" };

export function LiveAnalytics({ data, owner, lastActivityAt }: { data: AnalyticsData; owner: string; lastActivityAt: string | null }) {
  const t = data.totals;
  const trend = [
    { name: "Average risk", color: "#0078d4", data: data.avgRisk },
    { name: "Highest risk", color: "#dc2626", data: data.maxRisk },
  ];
  const decisions = data.decisions.map((d) => ({ ...d, color: DECISION_COLORS[d.name] ?? "#64748b" }));
  return (
    <>
      <PageHeader crumbs={[{ label: owner, href: "/dashboard" }, { label: "Analytics" }]} icon="chart" title="Analytics" subtitle={<>Release risk, decisions and outcomes from your repositories · last 12 weeks · <UpdatedAgo at={lastActivityAt} /></>} />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        <section className="grid grid-cols-2 riq-spot relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 text-white shadow-[0_24px_48px_-28px_rgba(10,60,160,0.7)] md:grid-cols-5">
          {[
            { k: "Releases assessed", v: String(t.releases) },
            { k: "Pull requests scored", v: String(t.assessedPrs) },
            { k: "Average risk", v: t.avgRisk === null ? "–" : `${t.avgRisk}/100` },
            { k: "Blocked", v: String(t.blocked) },
            { k: "Change failure rate", v: t.changeFailureRate === null ? "–" : `${t.changeFailureRate}%` },
          ].map((x, i) => (
            <div key={x.k} className={`px-6 py-5 ${i ? "md:border-l md:border-white/10" : ""}`}>
              <div className="text-[11px] font-medium uppercase tracking-wider text-iq-300">{x.k}</div>
              <div className="mt-1.5 text-[26px] font-semibold tabular-nums tracking-tight">{x.v}</div>
            </div>
          ))}
        </section>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader title="Risk trend" description="Weekly average and highest risk score (releases and PRs)" action={<Legend series={trend} />} />
            <div className="p-5"><LineChart labels={data.labels} series={trend} /></div>
          </Card>
          <Card>
            <CardHeader title="Recommendations" description="Decisions per week" action={<Legend series={decisions} />} />
            <div className="p-5"><StackedBars labels={data.labels} series={decisions} /></div>
          </Card>
          <Card>
            <CardHeader title="Top risk drivers" description="Risk points contributed by each rule, across all releases" />
            <div className="p-5">{data.drivers.length ? <BarList items={data.drivers} /> : <p className="text-[13px] text-slate-500">No risk drivers yet.</p>}</div>
          </Card>
          <Card>
            <CardHeader title="Average risk by repository" />
            <div className="p-5">{data.byRepository.length ? <BarList items={data.byRepository} mono format={(n) => `${n}/100`} /> : <p className="text-[13px] text-slate-500">No releases yet.</p>}</div>
            {data.outcomes.length > 0 && (
              <div className="border-t border-slate-100 p-5">
                <div className="mb-2 text-[12px] font-medium text-slate-500">Outcomes recorded</div>
                <BarList items={data.outcomes} />
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
