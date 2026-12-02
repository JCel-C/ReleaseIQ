"use client";

import { useEffect, useState } from "react";
import { cn, riskTone } from "@/lib/format";
import type { RiskLevel } from "@/lib/types";
import { RiskGauge } from "../charts/RiskGauge";
import { Icon } from "../ui/Icon";

/** Sample changes the landing page cycles through to show ReleaseIQ scoring live (illustrative). */
const SAMPLES: { service: string; change: string; score: number; level: RiskLevel; decision: string; factors: [string, number][]; approvals: [string, boolean][] }[] = [
  { service: "payments-api", change: "PR #482 · Multi-currency settlement", score: 64, level: "High", decision: "Approve with conditions", factors: [["Database migration", 14], ["Money movement", 11], ["Large change", 8]], approvals: [["Engineering lead", true], ["DBA", false], ["CAB", false]] },
  { service: "checkout-web", change: "PR #911 · Apple Pay button refresh", score: 18, level: "Low", decision: "Approve", factors: [["Customer-facing", 4], ["Small batch", -4], ["Tests included", -1]], approvals: [["Engineering lead", true]] },
  { service: "identity-svc", change: "v4.2.0 · Passkeys and token rotation", score: 81, level: "Critical", decision: "Delay", factors: [["Authentication", 18], ["Security-sensitive", 15], ["Infra change", 9]], approvals: [["Security", false], ["Platform / SRE", false], ["CAB", false]] },
];

export function LivePreview() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((n) => (n + 1) % SAMPLES.length), 4200);
    return () => {
      clearInterval(t);
    };
  }, [paused]);
  const s = SAMPLES[i];
  const tone = riskTone[s.level];
  const maxF = Math.max(...s.factors.map(([, v]) => Math.abs(v)));
  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="group relative rounded-xl bg-white p-5 text-slate-900 shadow-[0_30px_60px_-20px_rgba(0,0,0,0.55)] ring-1 ring-white/10 transition-transform duration-500 ease-out lg:-rotate-1 lg:hover:rotate-0 lg:hover:scale-[1.02]"
      aria-label="Example of a scored change"
    >
      <div className="flex items-center gap-2 text-[11.5px] font-medium text-slate-500">
        <span className="relative flex h-2 w-2"><span className="riq-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
        Scored just now
        <span className="ml-auto flex gap-1" role="tablist" aria-label="Example changes">
          {SAMPLES.map((x, n) => (
            <button key={x.change} type="button" role="tab" aria-selected={n === i} aria-label={x.change} onClick={() => setI(n)} className={cn("h-1.5 rounded-full transition-all duration-300", n === i ? "w-5 bg-azure-600" : "w-1.5 bg-slate-300 hover:bg-slate-400")} />
          ))}
        </span>
      </div>
      <div key={i} className="riq-page">
        <div className="mt-3 text-[12px] font-medium text-azure-700">{s.service}</div>
        <div className="text-[15px] font-semibold leading-snug">{s.change}</div>
        <div className="mt-2 flex items-center gap-4">
          <RiskGauge score={s.score} level={s.level} size={150} />
          <div className="min-w-0 flex-1 space-y-2">
            {s.factors.map(([label, v], n) => (
              <div key={label}>
                <div className="flex justify-between text-[11.5px]"><span className="truncate text-slate-600">{label}</span><span className={cn("tabular-nums font-medium", v > 0 ? "text-slate-700" : "text-emerald-700")}>{v > 0 ? "+" : ""}{v}</span></div>
                <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className={cn("riq-grow h-full rounded-full", v > 0 ? "bg-azure-500" : "bg-emerald-500")} style={{ width: `${(Math.abs(v) / maxF) * 100}%`, animationDelay: `${150 + n * 120}ms` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[12px] font-semibold ring-1 ring-inset", tone.bg, tone.text, tone.ring)}>{s.level} · {s.decision}</span>
          {s.approvals.map(([role, done]) => (
            <span key={role} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", done ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600")}>
              {done ? <Icon name="check" className="h-3 w-3" /> : <Icon name="clock" className="h-3 w-3" />}
              {role}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
