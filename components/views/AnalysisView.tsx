"use client";

import Link from "next/link";
import { DowntimeCard, MethodologyCard } from "../insights/InsightCards";
import { LinkedWorkCard } from "../insights/LinkedWorkCard";
import { PipelinesCard } from "../insights/PipelinesCard";
import { TestsCard } from "../insights/TestsCard";
import { demoInsights } from "@/lib/demoInsights";
import { useEffect, useMemo, useRef, useState } from "react";
import { analyze } from "@/lib/ai";
import { releases } from "@/lib/data";
import { cn, recTone, riskTone } from "@/lib/format";
import { levelFor } from "@/lib/risk";
import { RiskGauge } from "../charts/RiskGauge";
import { RecommendationBadge, RiskBadge } from "../release/badges";
import { PageHeader } from "../shell/PageHeader";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

const queue = releases
  .filter((r) => !["Deployed"].includes(r.status))
  .map((r) => ({ r, a: analyze(r) }))
  .sort((x, y) => y.a.risk.score - x.a.risk.score);

export function AnalysisView({ initialId }: { initialId?: string }) {
  const [id, setId] = useState(initialId && queue.some((q) => q.r.id === initialId) ? initialId : queue[0].r.id);
  const { r: release, a } = useMemo(() => queue.find((q) => q.r.id === id)!, [id]);
  const insights = useMemo(() => demoInsights(release), [release]);
  const [applied, setApplied] = useState<Set<number>>(new Set());
  const [thinking, setThinking] = useState(false);
  const [chat, setChat] = useState<{ q: string; a: string; pending?: boolean }[]>([]);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setApplied(new Set());
    setChat([]);
    setThinking(true);
    const t = setTimeout(() => setThinking(false), 700);
    return () => clearTimeout(t);
  }, [id]);

  useEffect(() => {
    if (chat.length) chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat]);

  const reduction = [...applied].reduce((s, i) => s + (a.mitigations[i]?.riskReduction ?? 0), 0);
  const projected = Math.max(4, a.risk.score - reduction);
  const projectedLevel = levelFor(projected);

  const ask = (q: string, ans: string) => {
    setChat((c) => [...c, { q, a: "", pending: true }]);
    setTimeout(() => setChat((c) => c.map((m, i) => (i === c.length - 1 ? { q, a: ans } : m))), 900);
  };

  const toggle = (i: number) =>
    setApplied((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });

  const maxImpact = Math.max(...a.risk.factors.map((f) => Math.abs(f.impact)));

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contoso Bank", href: "/demo" }, { label: "AI Analysis" }]}
        icon="sparkles"
        title="AI Analysis"
        subtitle="Release analysis, risk scoring, impact assessment and deployment recommendations, all grounded in your engineering signals"
        actions={
          <>
            <Button icon="download">Export to change record</Button>
            <Button variant="ai" icon="refresh" onClick={() => { setThinking(true); setTimeout(() => setThinking(false), 1100); }}>Regenerate</Button>
          </>
        }
      />

      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 px-6 py-5 lg:grid-cols-[260px_1fr]">
        {/* Queue */}
        <Card className="h-fit lg:sticky lg:top-16">
          <CardHeader title="Analysis queue" description="Sorted by risk" />
          <ul className="max-h-[70vh] overflow-y-auto p-1.5">
            {queue.map(({ r, a: qa }) => (
              <li key={r.id}>
                <button onClick={() => setId(r.id)} className={cn("w-full rounded-md px-3 py-2.5 text-left transition-colors", r.id === id ? "bg-azure-50 ring-1 ring-inset ring-azure-200" : "hover:bg-slate-50")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-medium text-slate-800">{r.name}</span>
                    <span className="text-[13px] font-semibold tabular-nums" style={{ color: riskTone[qa.risk.level].hex }}>{qa.risk.score}</span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-mono">{r.version}</span>
                    <span>{qa.recommendation}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <div className="min-w-0 space-y-5">
          {/* Assessment hero */}
          <section className="ai-border rounded-2xl shadow-[0_18px_40px_-28px_rgba(0,120,212,0.55)]">
            <div className="ai-surface rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12px] text-slate-500">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white"><Icon name="sparkles" className="h-3.5 w-3.5" /></span>
                  <span className="font-semibold text-iq-700">Release Steward Copilot</span>
                  <span>·</span>
                  <Link href={`/releases/${release.id}`} className="font-medium text-azure-700 hover:underline">{release.name} {release.version}</Link>
                  <span>·</span>
                  <span>{release.environment}</span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <Icon name="clock" className="h-3.5 w-3.5" /> Analyzed {thinking ? "just now" : "2 min ago"} · {release.signals.commits} commits, {release.changes.length} PRs, {a.similarIncidents.length} incidents, {release.policyChecks.length} policies
                </div>
              </div>

              {thinking ? (
                <div className="mt-4 space-y-2.5">
                  <div className="shimmer h-6 w-2/5 rounded" />
                  <div className="shimmer h-4 w-full rounded" />
                  <div className="shimmer h-4 w-11/12 rounded" />
                  <div className="shimmer h-4 w-3/5 rounded" />
                </div>
              ) : (
                <div className="mt-4 grid gap-5 md:grid-cols-[1fr_auto]">
                  <div>
                    <div className={cn("inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[15px] font-semibold", recTone[a.recommendation].bg, recTone[a.recommendation].text, recTone[a.recommendation].border)}>
                      <Icon name={recTone[a.recommendation].icon} className="h-4 w-4" />
                      {a.recommendation}
                    </div>
                    <h2 className="mt-3 text-[18px] font-semibold tracking-tight text-slate-900">{a.headline}</h2>
                    <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-slate-600">{a.narrative}</p>
                    {a.conditions.length > 0 && (
                      <div className="mt-4">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{a.recommendation === "Block" ? "Blocking issues" : "Conditions for approval"}</div>
                        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                          {a.conditions.map((c) => (
                            <li key={c} className="flex items-start gap-2 rounded-md bg-white/70 px-2.5 py-1.5 text-[12px] text-slate-700 ring-1 ring-inset ring-slate-200">
                              <Icon name="flag" className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
                              {c}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-center justify-center self-start rounded-lg bg-white/80 px-6 py-4 ring-1 ring-inset ring-slate-200">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Confidence</div>
                    <div className="mt-1 text-[32px] font-semibold tabular-nums text-slate-900">{a.confidence}%</div>
                    <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-iq-500 to-azure-600" style={{ width: `${a.confidence}%` }} /></div>
                    <div className="mt-2 text-center text-[10px] leading-tight text-slate-400">Based on 690 past<br />releases at Contoso</div>
                  </div>
                </div>
              )}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* Risk scoring */}
            <Card>
              <CardHeader icon="target" title="Risk scoring" description="What moves the score, and by how much" action={<RiskBadge level={projectedLevel} score={projected} />} />
              <div className="p-5">
                <div className="mb-3 flex flex-col items-center">
                  <RiskGauge score={a.risk.score} level={projectedLevel} projected={applied.size ? projected : undefined} size={170} />
                  {applied.size > 0 && <span className="mt-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">−{a.risk.score - projected} pts from mitigations</span>}
                </div>
                <ul className="space-y-1.5">
                  {a.risk.factors.slice(0, 7).map((f) => (
                    <li key={f.key} className="group grid grid-cols-[1fr_90px_34px] items-center gap-2 text-[12px]" title={f.evidence}>
                      <div className="min-w-0">
                        <div className="truncate text-slate-700">{f.label}</div>
                        <div className="truncate text-[10px] text-slate-400">{f.evidence}</div>
                      </div>
                      <div className="h-2 overflow-hidden rounded-sm bg-slate-50">
                        <div className={cn("h-full rounded-sm", f.impact > 0 ? "bg-orange-400" : "bg-emerald-400")} style={{ width: `${(Math.abs(f.impact) / maxImpact) * 100}%` }} />
                      </div>
                      <span className={cn("text-right font-medium tabular-nums", f.impact > 0 ? "text-orange-600" : "text-emerald-600")}>{f.impact > 0 ? "+" : ""}{f.impact}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>

            {/* Impact */}
            <Card>
              <CardHeader icon="layers" title="Impact assessment" description="Blast radius if this release fails" />
              <div className="p-5">
                <BlastRadius center={release.service} nodes={a.blastRadius} />
                <ul className="mt-3 divide-y divide-slate-100 text-[12px]">
                  {a.blastRadius.map((b) => (
                    <li key={b.service} className="flex items-center justify-between py-2">
                      <span className="flex items-center gap-2">
                        <span className={cn("h-2 w-2 rounded-full", b.dependency === "direct" ? "bg-orange-500" : "bg-amber-300")} />
                        <span className="font-mono text-slate-700">{b.service}</span>
                        <span className="text-slate-400">{b.dependency}</span>
                      </span>
                      <span className="text-slate-600">{b.usersAffected}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          </div>

          {/* Recommendations */}
          <Card>
            <CardHeader icon="zap" title="Deployment recommendations" description="Tick a mitigation to see how much it lowers the risk score" action={<span className="text-[12px] text-slate-500">Projected <strong className="tabular-nums" style={{ color: riskTone[projectedLevel].hex }}>{projected}</strong> · {projectedLevel}</span>} />
            <ul className="grid grid-cols-1 gap-3 p-5 md:grid-cols-2">
              {a.mitigations.map((m, i) => {
                const on = applied.has(i);
                return (
                  <li key={m.title}>
                    <button onClick={() => toggle(i)} className={cn("flex h-full w-full items-start gap-3 rounded-lg border p-3.5 text-left transition-all", on ? "border-iq-300 bg-iq-50/60 ring-1 ring-iq-200" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50")}>
                      <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "border-iq-600 bg-iq-600 text-white" : "border-slate-300 bg-white")}>
                        {on && <Icon name="check" className="h-3 w-3" strokeWidth={3} />}
                      </span>
                      <div className="flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-slate-900">{m.title}</span>
                          <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-px text-[11px] font-medium tabular-nums text-emerald-700">−{m.riskReduction}</span>
                        </div>
                        <p className="mt-1 text-[12px] leading-snug text-slate-500">{m.detail}</p>
                        <div className="mt-2 text-[11px] text-slate-400">Effort: {m.effort}</div>
                      </div>
                    </button>
                  </li>
                );
              })}
              {a.mitigations.length === 0 && <li className="text-[13px] text-slate-500">No mitigations needed. Ship with the standard canary.</li>}
            </ul>
          </Card>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <DowntimeCard estimate={insights.downtime} />
            <MethodologyCard conformance={insights.methodology.conformance} source={insights.methodology.source} />
          </div>
          <LinkedWorkCard work={insights.work} />
          <PipelinesCard pipelines={insights.pipelines} />
          <TestsCard tests={insights.tests} />

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* Similar incidents */}
            <Card>
              <CardHeader icon="history" title="Similar past incidents" description="Matched on change pattern, files touched and timing" />
              <ul className="divide-y divide-slate-100">
                {a.similarIncidents.map((inc) => (
                  <li key={inc.id} className="px-5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[13px] font-medium text-slate-800"><span className="font-mono text-[12px] text-azure-700">{inc.id}</span> {inc.title}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{inc.date} · {inc.outcome}</div>
                      </div>
                      <div className="w-20 shrink-0 text-right">
                        <div className="text-[13px] font-semibold tabular-nums text-slate-900">{inc.similarity}%</div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-iq-500" style={{ width: `${inc.similarity}%` }} /></div>
                      </div>
                    </div>
                  </li>
                ))}
                {a.similarIncidents.length === 0 && <li className="px-5 py-6 text-center text-[13px] text-slate-500">No similar incidents in the last 12 months.</li>}
              </ul>
            </Card>

            {/* Ask */}
            <Card className="flex flex-col">
              <CardHeader icon="sparkles" title="Ask Release Steward" description="Answers come only from this release's data" />
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4" style={{ maxHeight: 280 }}>
                {chat.length === 0 && <p className="text-[12px] text-slate-400">Ask about risk, scope, approvals or rollout. Try one of these:</p>}
                {chat.map((m, i) => (
                  <div key={i} className="space-y-2">
                    <div className="ml-auto w-fit max-w-[85%] rounded-lg rounded-br-sm bg-azure-600 px-3 py-2 text-[13px] text-white">{m.q}</div>
                    <div className="flex gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white"><Icon name="sparkles" className="h-3 w-3" /></span>
                      <div className="max-w-[90%] rounded-lg rounded-tl-sm bg-slate-50 px-3 py-2 text-[13px] leading-relaxed text-slate-700 ring-1 ring-inset ring-slate-200">
                        {m.pending ? <span className="inline-flex gap-1"><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" /><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:120ms]" /><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:240ms]" /></span> : m.a}
                      </div>
                    </div>
                  </div>
                ))}
                <div ref={chatEnd} />
              </div>
              <div className="border-t border-slate-100 p-3">
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {a.suggestedQuestions.map((s) => (
                    <button key={s.q} onClick={() => ask(s.q, s.a)} className="rounded-full border border-iq-200 bg-iq-50 px-2.5 py-1 text-[11px] font-medium text-iq-800 hover:bg-iq-100">{s.q}</button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const input = (e.currentTarget.elements.namedItem("q") as HTMLInputElement);
                    if (!input.value.trim()) return;
                    ask(input.value, `I looked at ${release.name} ${release.version}'s signals, policy results and incident history. ${a.headline} The main driver is ${a.risk.factors[0]?.label.toLowerCase()} (${a.risk.factors[0]?.evidence}).`);
                    input.value = "";
                  }}
                  className="flex items-center gap-2 rounded-md border border-slate-200 px-2.5 focus-within:border-azure-500 focus-within:ring-2 focus-within:ring-azure-100"
                >
                  <input name="q" className="h-9 flex-1 bg-transparent text-[13px] outline-none placeholder:text-slate-400" placeholder={`Ask about ${release.name} ${release.version}…`} />
                  <button type="submit" className="text-azure-600 hover:text-azure-800" aria-label="Send"><Icon name="send" /></button>
                </form>
              </div>
            </Card>
          </div>

          <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Icon name="shield" className="h-3.5 w-3.5" />
            Deterministic risk engine plus an LLM explanation layer. Every recommendation cites its evidence and is logged for audit. <RecommendationBadge rec={a.recommendation} />
          </p>
        </div>
      </div>
    </>
  );
}

function BlastRadius({ center, nodes }: { center: string; nodes: { service: string; dependency: "direct" | "indirect" }[] }) {
  const W = 400;
  const H = 180;
  const cx = W / 2;
  const cy = H / 2;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <ellipse cx={cx} cy={cy} rx="140" ry="64" fill="none" stroke="#eef2f6" strokeDasharray="3 4" />
      {nodes.map((n, i) => {
        const ang = -Math.PI / 2 + (2 * Math.PI * i) / nodes.length + (nodes.length % 2 ? 0 : Math.PI / nodes.length);
        const k = n.dependency === "direct" ? 1 : 1.12;
        const xx = Math.max(56, Math.min(W - 56, cx + Math.cos(ang) * 140 * k));
        const yy = Math.max(16, Math.min(H - 16, cy + Math.sin(ang) * 64 * k));
        return (
          <g key={n.service}>
            <line x1={cx} y1={cy} x2={xx} y2={yy} stroke={n.dependency === "direct" ? "#fdba74" : "#fde68a"} strokeWidth="1.5" strokeDasharray={n.dependency === "indirect" ? "4 3" : undefined} />
            <rect x={xx - 54} y={yy - 11} width="108" height="22" rx="11" fill="#fff" stroke={n.dependency === "direct" ? "#fb923c" : "#fcd34d"} />
            <text x={xx} y={yy + 3.5} textAnchor="middle" className="fill-slate-700 font-mono text-[10px]">{n.service.length > 18 ? n.service.slice(0, 17) + "…" : n.service}</text>
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r="34" fill="#0b1f3a" />
      <circle cx={cx} cy={cy} r="40" fill="none" stroke="#00b7a8" strokeOpacity="0.4" strokeWidth="3" />
      <text x={cx} y={cy + 3} textAnchor="middle" className="fill-white font-mono text-[8.5px]">{center.length > 14 ? center.slice(0, 13) + "…" : center}</text>
    </svg>
  );
}
