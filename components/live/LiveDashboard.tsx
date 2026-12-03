import { CountUp } from "../motion/CountUp";
import Link from "next/link";
import { riskTone } from "@/lib/format";
import type { Level, Overview } from "@/lib/live/views";
import { Donut } from "../charts/Donut";
import { Sparkline } from "../charts/Sparkline";
import { RiskBadge } from "../release/badges";
import { PageHeader } from "../shell/PageHeader";
import { Icon, type IconName } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";
import { SyncNowButton } from "./actions";
import { LiveFeed, UpdatedAgo } from "./LiveProvider";
import { DecisionBadge, LiveTable } from "./parts";
import type { GovernanceSummary } from "@/lib/governance/store";
import { GateBadge } from "../governance/parts";

export function LiveDashboard({ data, repositoryIds, owner, gov }: { data: Overview; repositoryIds: number[]; owner: string; gov: GovernanceSummary }) {
  const k = data.kpis;
  const riskiest = data.openPrs[0] ?? data.recentReleases[0];
  const blocked = data.pipeline.find((x) => x.decision === "Block");
  const levels: Level[] = ["Low", "Medium", "High", "Critical"];
  const dist = levels.map((l) => ({ label: l, value: data.distribution[l], color: riskTone[l].hex }));
  const totalDist = dist.reduce((s, d) => s + d.value, 0);
  const kpis: { label: string; value: string; hint: string; data: number[]; color: string; icon: IconName }[] = [
    { label: "Releases this week", value: String(k.releasesThisWeek), hint: `${k.releasesLastWeek} last week`, data: data.weekly.releases, color: "#0078d4", icon: "rocket" },
    { label: "Average open risk", value: k.avgOpenRisk === null ? "–" : String(k.avgOpenRisk), hint: data.openPrs.length ? `across ${data.openPrs.length} open PRs` : "latest releases", data: data.weekly.avgRisk, color: "#00b7a8", icon: "target" },
    { label: "Pending approvals", value: String(gov.pendingApprovals), hint: `${gov.gates.Blocked} blocked · ${gov.gates["Needs action"]} need action · ${gov.gates.Compliant} compliant`, data: [], color: "#d97706", icon: "users" },
    { label: "Change failure rate", value: k.changeFailureRate === null ? "–" : `${k.changeFailureRate}%`, hint: k.outcomesRecorded ? `${k.outcomesRecorded} outcomes recorded` : "no outcomes recorded yet", data: [], color: "#059669", icon: "shield" },
  ];

  return (
    <>
      <PageHeader
        crumbs={[{ label: owner }, { label: "Release governance" }]}
        icon="home"
        title="Release governance"
        subtitle={<>Know the risk before you release · {data.repositories} connected {data.repositories === 1 ? "repository" : "repositories"} · <UpdatedAgo at={data.lastActivityAt} /></>}
        actions={
          <>
            <SyncNowButton repositoryIds={repositoryIds} />
            <Link href="/connect"><Button icon="plus">Connect repository</Button></Link>
          </>
        }
      />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        <section className="ai-border rounded-2xl shadow-[0_18px_40px_-28px_rgba(0,120,212,0.55)]">
          <div className="ai-surface flex flex-col gap-4 rounded-2xl p-5 lg:flex-row lg:items-center">
            <div className="flex-1">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-iq-700">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white"><Icon name="sparkles" className="h-3.5 w-3.5" /></span>
                ReleaseIQ briefing
                <span className="font-normal text-slate-400">· live</span>
              </div>
              <p className="mt-2.5 max-w-3xl text-[15px] leading-relaxed text-slate-800">
                {riskiest ? (
                  <>
                    <strong className="font-semibold">{gov.pendingApprovals} approval{gov.pendingApprovals === 1 ? "" : "s"} pending{gov.gates.Blocked ? `, ${gov.gates.Blocked} change${gov.gates.Blocked === 1 ? "" : "s"} blocked by policy` : ""}.</strong>{" "}
                    <Link href={riskiest.href} className="font-medium text-azure-700 hover:underline">{riskiest.service} {riskiest.label}</Link> is the riskiest ({riskiest.risk}/100, {riskiest.decision.toLowerCase()}){riskiest.driver ? <>, driven by {riskiest.driver.toLowerCase()}</> : null}.
                    {blocked && blocked !== riskiest && <> <Link href={blocked.href} className="font-medium text-azure-700 hover:underline">{blocked.service} {blocked.label}</Link> is blocked.</>}
                  </>
                ) : (
                  <>Your repositories are connected. Open a pull request or publish a release and it will be scored here within seconds.</>
                )}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {gov.pendingApprovals > 0 && <Link href="/approvals"><Button icon="users">Approvals ({gov.pendingApprovals})</Button></Link>}
              {riskiest && <Link href={riskiest.href}><Button variant="ai" icon="sparkles">Review {riskiest.label}</Button></Link>}
            </div>
          </div>
        </section>

        <div className="riq-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((x) => (
            <Card key={x.label} className="riq-lift p-4">
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500"><Icon name={x.icon} className="h-3.5 w-3.5 text-slate-400" />{x.label}</span>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[26px] font-semibold tabular-nums tracking-tight text-slate-900"><CountUp value={x.value} /></div>
                  <div className="text-[11px] text-slate-400">{x.hint}</div>
                </div>
                {x.data.length > 1 && <div className="w-28"><Sparkline data={x.data} color={x.color} /></div>}
              </div>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="space-y-5 xl:col-span-2">
            <Card>
              <CardHeader title="Open pull requests" description="Scored as release candidates on every push, before they merge." icon="git" action={<Link href="/releases" className="text-[12px] font-medium text-azure-700 hover:underline">View all</Link>} />
              <LiveTable items={data.openPrs.slice(0, 10)} compact gates={gov.byKey} empty="No open pull requests right now. Open one on a connected repository and watch it appear." />
            </Card>
            <Card>
              <CardHeader title="Recent releases" description="Every GitHub release, assessed with explanations." icon="rocket" />
              <LiveTable items={data.recentReleases.slice(0, 8)} compact gates={gov.byKey} empty="No releases imported yet." />
            </Card>
          </div>
          <div className="space-y-5">
            <Card>
              <CardHeader title="Live activity" description="Webhooks, syncs and new scores as they happen" icon="zap" />
              <LiveFeed />
            </Card>
            <Card>
              <CardHeader title="Risk distribution" description="Open PRs and recent releases" />
              <div className="flex items-center gap-5 p-5">
                <Donut segments={dist} label={String(totalDist)} sublabel="changes" />
                <ul className="flex-1 space-y-2 text-[13px]">
                  {dist.map((d) => (
                    <li key={d.label} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: d.color }} /><span className="flex-1 text-slate-600">{d.label}</span><span className="font-medium tabular-nums">{d.value}</span></li>
                  ))}
                </ul>
              </div>
            </Card>
            <Card>
              <CardHeader title="Needs attention" icon="alert" />
              <ul className="divide-y divide-slate-100">
                {data.pipeline.filter((x) => x.decision !== "Approve" || (gov.byKey[x.key] && gov.byKey[x.key] !== "Compliant")).slice(0, 4).map((x) => (
                  <li key={x.key}>
                    <Link href={x.href} className="block px-5 py-3 hover:bg-slate-50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-slate-900">{x.service} <span className="font-mono text-[11px] font-normal text-slate-400">{x.label}</span></span>
                        <RiskBadge level={x.level} score={x.risk} />
                      </div>
                      <p className="mt-1 line-clamp-2 text-[12px] text-slate-500">{x.title ?? x.repository}{x.driver ? ` · top driver: ${x.driver.toLowerCase()}` : ""}</p>
                      <div className="mt-1.5 flex gap-1.5"><DecisionBadge decision={x.decision} />{gov.byKey[x.key] && <GateBadge status={gov.byKey[x.key]} />}</div>
                    </Link>
                  </li>
                ))}
                {!data.pipeline.some((x) => x.decision !== "Approve" || (gov.byKey[x.key] && gov.byKey[x.key] !== "Compliant")) && <li className="px-5 py-4 text-[13px] text-slate-500">Nothing needs attention.</li>}
              </ul>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
