"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";

const FACTORS: { id: string; label: string; points: number; why: string }[] = [
  { id: "payments", label: "Touches payment or customer-facing code", points: 14, why: "Customers see these changes directly." },
  { id: "migration", label: "Includes a database migration", points: 18, why: "Schema changes are hard to roll back." },
  { id: "auth", label: "Changes authentication or secrets", points: 16, why: "Security-sensitive code needs a closer look." },
  { id: "large", label: "Large change (40+ files)", points: 12, why: "Big batches are harder to review and verify." },
  { id: "shared", label: "Edits a shared library", points: 8, why: "A defect surfaces wherever it's imported." },
  { id: "notests", label: "No test changes", points: 10, why: "Nothing proves the changed paths still work." },
  { id: "friday", label: "Released on a Friday evening", points: 6, why: "Fewer people around if it goes wrong." },
];
const MITIGATIONS: { id: string; label: string; points: number; why: string }[] = [
  { id: "flag", label: "Behind a feature flag", points: -10, why: "Can be switched off without a deploy." },
  { id: "rollback", label: "Rollback plan signed off", points: -6, why: "Recovery is planned, not improvised." },
  { id: "staged", label: "Tested in staging first", points: -6, why: "Already seen working in a production-like place." },
];

/** An illustrative risk score: tick what's in the change, see the score and the reasons move. */
export function RiskSimulator() {
  const [on, setOn] = useState<Set<string>>(new Set(["payments", "notests", "flag"]));
  const toggle = (id: string) => setOn((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const active = [...FACTORS, ...MITIGATIONS].filter((f) => on.has(f.id));
  const score = Math.max(2, Math.min(100, 6 + active.reduce((a, f) => a + f.points, 0)));
  const level = score >= 70 ? { t: "High", c: "text-red-600", bar: "#dc2626", rec: "Delay: needs CAB review" } : score >= 40 ? { t: "Medium", c: "text-amber-600", bar: "#d97706", rec: "Approve with conditions" } : { t: "Low", c: "text-iq-700", bar: "#00968a", rec: "Approve: standard process" };
  const R = 52;
  const C = Math.PI * R;
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="grid gap-4 sm:grid-cols-2">
        {[{ title: "What's in the change", list: FACTORS }, { title: "What reduces the risk", list: MITIGATIONS }].map((g) => (
          <div key={g.title}>
            <p className="pb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">{g.title}</p>
            <ul className="grid gap-1.5">
              {g.list.map((f) => (
                <li key={f.id}>
                  <button type="button" aria-pressed={on.has(f.id)} onClick={() => toggle(f.id)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] ring-1 transition-all hover:-translate-y-0.5 hover:shadow-md", on.has(f.id) ? "bg-azure-50 text-slate-900 ring-azure-300" : "bg-white text-slate-700 ring-slate-200 hover:ring-azure-200")}>
                    <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors", on.has(f.id) ? "border-azure-600 bg-azure-600 text-white" : "border-slate-300")}>{on.has(f.id) && <Icon name="check" className="h-3.5 w-3.5" />}</span>
                    <span className="flex-1">{f.label}</span>
                    <span className={cn("text-[12px] font-semibold tabular-nums", f.points > 0 ? "text-red-600" : "text-iq-700")}>{f.points > 0 ? "+" : ""}{f.points}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div aria-live="polite" className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
        <svg viewBox="0 0 128 72" className="mx-auto w-48">
          <path d={`M12 64 A${R} ${R} 0 0 1 116 64`} fill="none" stroke="#e2e8f0" strokeWidth="10" strokeLinecap="round" />
          <path d={`M12 64 A${R} ${R} 0 0 1 116 64`} fill="none" stroke={level.bar} strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - score / 100)} style={{ transition: "stroke-dashoffset 0.6s cubic-bezier(0.2,0.7,0.2,1), stroke 0.4s" }} />
          <text x="64" y="58" textAnchor="middle" className="fill-slate-900" style={{ fontSize: 26, fontWeight: 700 }}>{score}</text>
        </svg>
        <p className={cn("text-center text-[15px] font-semibold", level.c)}>{level.t} risk</p>
        <p className="text-center text-[13px] text-slate-600">{level.rec}</p>
        <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3">
          {active.length ? active.sort((a, b) => b.points - a.points).map((f) => (
            <li key={f.id} className="riq-page flex gap-2 text-[12.5px] text-slate-600">
              <span className={cn("w-8 shrink-0 text-right font-semibold tabular-nums", f.points > 0 ? "text-red-600" : "text-iq-700")}>{f.points > 0 ? "+" : ""}{f.points}</span>
              <span>{f.why}</span>
            </li>
          )) : <li className="text-[12.5px] text-slate-500">A small, routine change. Nothing adds risk.</li>}
        </ul>
        <p className="mt-3 text-[11px] text-slate-400">Illustrative. The real engine reads the change from GitHub and weighs many more factors.</p>
      </div>
    </div>
  );
}
