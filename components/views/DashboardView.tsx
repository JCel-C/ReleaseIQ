import { CountUp } from "../motion/CountUp";
import Link from "next/link";
import { analyze } from "@/lib/ai";
import { analytics, releases } from "@/lib/data";
import { riskTone } from "@/lib/format";
import type { RiskLevel } from "@/lib/types";
import { Donut } from "../charts/Donut";
import { Sparkline } from "../charts/Sparkline";
import { RecommendationBadge, RiskBadge } from "../release/badges";
import { ReleaseTable } from "../release/ReleaseTable";
import { Command, CommandBar, PageHeader } from "../shell/PageHeader";
import { Icon, type IconName } from "../ui/Icon";
import { Button, Card, CardHeader, Delta } from "../ui/primitives";

export function DashboardView() {
  const analyzed = releases.map((r) => ({ r, a: analyze(r) }));
  const open = analyzed.filter(({ r }) => !["Deployed", "Rolled back"].includes(r.status));
  const sorted = [...open].sort((x, y) => y.a.risk.score - x.a.risk.score);
  const top = sorted[0];
  const blocked = analyzed.find(({ a }) => a.recommendation === "Block");
  const pending = analyzed.filter(({ r }) => r.status === "Pending approval" || r.status === "In review").length;
  const avgRisk = Math.round(open.reduce((s, x) => s + x.a.risk.score, 0) / open.length);

  const levels: RiskLevel[] = ["Low", "Medium", "High", "Critical"];
  const dist = levels.map((l) => ({ label: l, value: analyzed.filter(({ a }) => a.risk.level === l).length, color: riskTone[l].hex }));

  const kpis: { label: string; value: string; delta: number; suffix?: string; goodWhen: "up" | "down"; data: number[]; color: string; icon: IconName; hint: string }[] = [
    { label: "Releases this week", value: String(analytics.deploys.success.at(-1)! + analytics.deploys.rolledBack.at(-1)!), delta: 6, goodWhen: "up", data: analytics.deploys.success, color: "#0078d4", icon: "rocket", hint: "vs. last week" },
    { label: "Average open risk", value: String(avgRisk), delta: -8, suffix: " pts", goodWhen: "down", data: [52, 50, 49, 47, 46, 44, 45, 42, 41, 40, 39, avgRisk], color: "#00b7a8", icon: "target", hint: "across open releases" },
    { label: "Awaiting decision", value: String(pending), delta: -2, suffix: "", goodWhen: "down", data: [9, 8, 9, 7, 8, 6, 7, 5, 6, 5, 6, pending], color: "#d97706", icon: "users", hint: "median wait 4.8h" },
    { label: "Change failure rate", value: `${analytics.changeFailureRate.at(-1)}%`, delta: -7.8, goodWhen: "down", data: analytics.changeFailureRate, color: "#059669", icon: "shield", hint: "vs. 12 weeks ago" },
  ];

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contoso Bank" }, { label: "Release governance" }]}
        icon="home"
        title="Release governance"
        subtitle="Know the risk before you release · Week of Nov 24, 2026 · 9 releases across 9 services"
        actions={
          <>
            <Button icon="download">Export evidence</Button>
            <Button variant="primary" icon="plus">New release</Button>
          </>
        }
      />
      <CommandBar>
        <Command icon="refresh">Refresh</Command>
        <Command icon="filter">Filter: All environments</Command>
        <Command icon="calendar">Next 7 days</Command>
        <Command icon="sparkles">Re-analyze all</Command>
      </CommandBar>

      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        {/* AI briefing */}
        <section className="ai-border rounded-2xl shadow-[0_18px_40px_-28px_rgba(0,120,212,0.55)]">
          <div className="ai-surface flex flex-col gap-4 rounded-2xl p-5 lg:flex-row lg:items-center">
            <div className="flex-1">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-iq-700">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white">
                  <Icon name="sparkles" className="h-3.5 w-3.5" />
                </span>
                ReleaseIQ briefing
                <span className="font-normal text-slate-400">· updated 2 min ago</span>
              </div>
              <p className="mt-2.5 max-w-3xl text-[15px] leading-relaxed text-slate-800">
                <strong className="font-semibold">{pending} releases need a decision before Monday.</strong>{" "}
                <Link href={`/releases/${top.r.id}`} className="font-medium text-azure-700 hover:underline">{top.r.name} {top.r.version}</Link> is the riskiest this week ({top.a.risk.score}/100). Its change pattern matches a past settlement incident, and it's scheduled in a peak-traffic window.
                {blocked && (
                  <>
                    {" "}<Link href={`/releases/${blocked.r.id}`} className="font-medium text-azure-700 hover:underline">{blocked.r.name}</Link> is blocked by a critical CVE.
                  </>
                )}{" "}
                Everything else can ship with a standard canary.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link href={`/analysis?id=${top.r.id}`}>
                <Button variant="ai" icon="sparkles">Review {top.r.name}</Button>
              </Link>
            </div>
          </div>
        </section>

        {/* KPIs */}
        <div className="riq-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((k) => (
            <Card key={k.label} className="riq-lift p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500">
                  <Icon name={k.icon} className="h-3.5 w-3.5 text-slate-400" />
                  {k.label}
                </span>
                <Delta value={k.delta} suffix={k.suffix ?? "%"} goodWhen={k.goodWhen} />
              </div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[26px] font-semibold tabular-nums tracking-tight text-slate-900"><CountUp value={k.value} /></div>
                  <div className="text-[11px] text-slate-400">{k.hint}</div>
                </div>
                <div className="w-28"><Sparkline data={k.data} color={k.color} /></div>
              </div>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader
              title="Release pipeline"
              description="Every release is scored, checked against policy and given an AI recommendation as soon as it's cut."
              action={<Link href="/releases" className="text-[12px] font-medium text-azure-700 hover:underline">View all</Link>}
            />
            <ReleaseTable releases={sorted.map((x) => x.r)} compact />
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader title="Risk distribution" description="All releases this week" />
              <div className="flex items-center gap-5 p-5">
                <Donut segments={dist} label={String(releases.length)} sublabel="releases" />
                <ul className="flex-1 space-y-2 text-[13px]">
                  {dist.map((d) => (
                    <li key={d.label} className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: d.color }} />
                      <span className="flex-1 text-slate-600">{d.label}</span>
                      <span className="font-medium tabular-nums">{d.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>

            <Card>
              <CardHeader title="Needs attention" icon="alert" />
              <ul className="divide-y divide-slate-100">
                {sorted.filter((x) => x.a.recommendation !== "Approve").slice(0, 4).map(({ r, a }) => (
                  <li key={r.id}>
                    <Link href={`/releases/${r.id}`} className="block px-5 py-3 hover:bg-slate-50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-slate-900">{r.name} <span className="font-mono text-[11px] font-normal text-slate-400">{r.version}</span></span>
                        <RiskBadge level={a.risk.level} score={a.risk.score} />
                      </div>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-slate-500">{a.headline} Top driver: {a.risk.factors[0]?.label.toLowerCase()}.</p>
                      <div className="mt-1.5"><RecommendationBadge rec={a.recommendation} /></div>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
