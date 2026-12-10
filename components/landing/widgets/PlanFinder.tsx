"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import { RequestDemoButton } from "../RequestDemo";

type P = { id: string; name: string; repositories: number | null; members: number | null; methodologies: number | null };

/** Move the sliders to see which plan fits. */
export function PlanFinder({ plans }: { plans: P[] }) {
  const [repos, setRepos] = useState(8);
  const [people, setPeople] = useState(20);
  const paid = plans.filter((p) => p.id !== "trial");
  const fit = paid.find((p) => (p.repositories === null || repos <= p.repositories) && (p.members === null || people <= p.members)) ?? paid[paid.length - 1];
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="grid gap-5 rounded-2xl bg-white p-5 ring-1 ring-slate-200">
        {[{ label: "Repositories", v: repos, set: setRepos, max: 120 }, { label: "People who use Release Steward", v: people, set: setPeople, max: 400 }].map((s) => (
          <label key={s.label} className="grid gap-2">
            <span className="flex items-baseline justify-between text-[14px] font-medium text-slate-700">{s.label}<span className="text-[24px] font-bold tabular-nums text-azure-800">{s.v}{s.v === s.max ? "+" : ""}</span></span>
            <input type="range" min={1} max={s.max} value={s.v} onChange={(e) => s.set(Number(e.target.value))} className="w-full accent-[#0078d4]" />
          </label>
        ))}
        <div className="flex flex-wrap gap-2">
          {paid.map((p) => <span key={p.id} className={cn("rounded-full px-3 py-1 text-[12.5px] ring-1 transition-all", p.id === fit.id ? "bg-azure-600 text-white ring-azure-600" : "text-slate-500 ring-slate-200")}>{p.name}: {p.repositories ?? "unlimited"} repositories, {p.members ?? "unlimited"} people</span>)}
        </div>
      </div>
      <div aria-live="polite" className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c3a8a] to-navy-900 p-5 text-white">
        <p className="text-[11.5px] font-semibold uppercase tracking-wider text-iq-300">Best fit</p>
        <p key={fit.id} className="riq-page mt-1 text-[28px] font-bold">{fit.name}</p>
        <p className="mt-1 text-[13.5px] text-white/75">Up to {fit.repositories ?? "unlimited"} repositories, {fit.members ?? "unlimited"} people and {fit.methodologies ?? "unlimited"} custom methodologies.</p>
        <div className="mt-4 grid gap-2">
          {fit.id === "enterprise" ? <RequestDemoButton source="pricing-finder" light size="sm" label="Talk to us" /> : <Link href="/signup" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-white text-[14px] font-semibold text-navy-900 transition-colors hover:bg-azure-50">Start with a free trial<Icon name="arrowRight" className="h-4 w-4" /></Link>}
          <p className="text-[12px] text-white/60">Every plan starts with 14 days free, no card needed.</p>
        </div>
      </div>
    </div>
  );
}
