import { analytics, weeks } from "@/lib/data";
import { riskTone } from "@/lib/format";
import { levelFor } from "@/lib/risk";
import type { RiskLevel } from "@/lib/types";
import { BarList } from "../charts/BarList";
import { Legend, LineChart } from "../charts/LineChart";
import { Sparkline } from "../charts/Sparkline";
import { StackedBars } from "../charts/StackedBars";
import { Command, CommandBar, PageHeader } from "../shell/PageHeader";
import { Icon, type IconName } from "../ui/Icon";
import { Button, Card, CardHeader, Delta } from "../ui/primitives";

const pctChange = (arr: number[]) => Math.round(((arr.at(-1)! - arr[0]) / arr[0]) * 100);

export function AnalyticsView() {
  const d = analytics;
  const dora: { label: string; value: string; unit: string; data: number[]; goodWhen: "up" | "down"; color: string; icon: IconName; band: string }[] = [
    { label: "Deployment frequency", value: String(d.deploys.success.at(-1)), unit: "/ week", data: d.deploys.success, goodWhen: "up", color: "#0078d4", icon: "rocket", band: "Elite" },
    { label: "Lead time for changes", value: String(d.leadTimeHours.at(-1)), unit: "hours", data: d.leadTimeHours, goodWhen: "down", color: "#00b7a8", icon: "clock", band: "High" },
    { label: "Change failure rate", value: String(d.changeFailureRate.at(-1)), unit: "%", data: d.changeFailureRate, goodWhen: "down", color: "#059669", icon: "shield", band: "Elite" },
    { label: "Time to restore", value: String(d.mttrMinutes.at(-1)), unit: "min", data: d.mttrMinutes, goodWhen: "down", color: "#7c3aed", icon: "refresh", band: "Elite" },
  ];

  const stopped = d.deploys.blockedByAI.reduce((a, b) => a + b, 0);
  const lowRate = d.calibration[0].incidents / d.calibration[0].predicted;
  const critRate = d.calibration[3].incidents / d.calibration[3].predicted;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contoso Bank", href: "/demo" }, { label: "Analytics" }]}
        icon="chart"
        title="Analytics"
        subtitle="Delivery performance, governance health and how well the AI predicts risk · last 12 weeks"
        actions={
          <>
            <Button icon="calendar">Sep 8 – Nov 28, 2026</Button>
            <Button icon="download">Board report</Button>
          </>
        }
      />
      <CommandBar>
        <Command icon="filter">All teams</Command>
        <Command icon="server">All services</Command>
        <Command icon="layers">Production only</Command>
      </CommandBar>

      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        {/* Value strip */}
        <section className="grid grid-cols-1 riq-spot relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 text-white shadow-[0_24px_48px_-28px_rgba(10,60,160,0.7)] md:grid-cols-4">
          {[
            { k: "Risky deploys stopped", v: String(stopped), s: "before reaching production" },
            { k: "Incidents avoided (est.)", v: "23", s: "based on past incident rates" },
            { k: "Downtime cost avoided", v: "$1.8M", s: "at $9.4k per outage-minute" },
            { k: "Approval cycle time", v: `−${Math.abs(pctChange(d.approvalHours))}%`, s: `${d.approvalHours[0]}h → ${d.approvalHours.at(-1)}h median` },
          ].map((x, i) => (
            <div key={x.k} className={`px-6 py-5 ${i ? "md:border-l md:border-white/10" : ""}`}>
              <div className="text-[11px] font-medium uppercase tracking-wider text-iq-300">{x.k}</div>
              <div className="mt-1.5 text-[28px] font-semibold tabular-nums tracking-tight">{x.v}</div>
              <div className="text-[12px] text-white/50">{x.s}</div>
            </div>
          ))}
        </section>

        {/* DORA */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {dora.map((m) => (
            <Card key={m.label} className="p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500"><Icon name={m.icon} className="h-3.5 w-3.5 text-slate-400" />{m.label}</span>
                <span className="rounded bg-iq-50 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-iq-700">DORA · {m.band}</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-[26px] font-semibold tabular-nums tracking-tight">{m.value}</span>
                <span className="text-[12px] text-slate-400">{m.unit}</span>
                <span className="ml-auto"><Delta value={pctChange(m.data)} goodWhen={m.goodWhen} /></span>
              </div>
              <div className="mt-2"><Sparkline data={m.data} color={m.color} height={40} /></div>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader
              title="Release outcomes"
              description="Weekly releases by outcome. Rollbacks fall as Release Steward stops risky changes earlier."
              action={<Legend series={[{ name: "Successful", color: "#0078d4" }, { name: "Rolled back", color: "#f97316" }, { name: "Stopped by Release Steward", color: "#00b7a8" }]} />}
            />
            <div className="p-4">
              <StackedBars
                labels={weeks}
                series={[
                  { name: "Successful", color: "#0078d4", data: d.deploys.success },
                  { name: "Rolled back", color: "#f97316", data: d.deploys.rolledBack },
                  { name: "Stopped by Release Steward", color: "#00b7a8", data: d.deploys.blockedByAI },
                ]}
                height={240}
              />
            </div>
          </Card>

          <Card>
            <CardHeader icon="target" title="AI prediction accuracy" description="Share of releases in each predicted band that caused an incident" />
            <div className="p-5">
              <div className="space-y-3">
                {d.calibration.map((c) => {
                  const rate = (c.incidents / c.predicted) * 100;
                  return (
                    <div key={c.band}>
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium" style={{ color: riskTone[c.band as RiskLevel].hex }}>{c.band}</span>
                        <span className="tabular-nums text-slate-500">{c.incidents} of {c.predicted} · <strong className="text-slate-900">{rate.toFixed(1)}%</strong></span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full" style={{ width: `${Math.max(2, rate * 2)}%`, background: riskTone[c.band as RiskLevel].hex }} />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-5 rounded-lg bg-iq-50 p-3 text-[12px] leading-relaxed text-iq-900 ring-1 ring-inset ring-iq-100">
                <Icon name="sparkles" className="mr-1 inline h-3.5 w-3.5 text-iq-600" />
                Releases scored <strong>Critical</strong> were <strong>{Math.round(critRate / lowRate)}×</strong> more likely to cause an incident than <strong>Low</strong>. The score separates safe releases from risky ones.
              </div>
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Change failure rate" description="Share of production deploys that caused a degradation or rollback" action={<Legend series={[{ name: "CFR %", color: "#059669" }]} />} />
            <div className="p-4"><LineChart labels={weeks} series={[{ name: "Change failure rate", color: "#059669", data: d.changeFailureRate }]} suffix="%" /></div>
          </Card>
          <Card>
            <CardHeader title="Approval cycle time" description="Median hours from release cut to CAB decision" action={<Legend series={[{ name: "Approval time", color: "#0078d4" }, { name: "Lead time", color: "#00b7a8" }]} />} />
            <div className="p-4">
              <LineChart labels={weeks} series={[{ name: "Approval (h)", color: "#0078d4", data: d.approvalHours }, { name: "Lead time (h)", color: "#00b7a8", data: d.leadTimeHours }]} suffix="h" />
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader icon="server" title="Average risk by service" description="Mean risk score of releases this quarter" />
            <div className="p-4">
              <BarList mono items={d.riskByService} max={100} accent={(v) => (({ Low: "bg-emerald-500/15", Medium: "bg-amber-500/20", High: "bg-orange-500/20", Critical: "bg-red-500/20" }) as Record<RiskLevel, string>)[levelFor(v)]} />
            </div>
          </Card>
          <Card>
            <CardHeader icon="shield" title="Top policy violations" description="Gate failures and warnings, last 12 weeks" />
            <div className="p-4"><BarList items={d.violations} color="bg-azure-500/15" /></div>
          </Card>
        </div>
      </div>
    </>
  );
}
