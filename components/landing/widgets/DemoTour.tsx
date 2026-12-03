"use client";

import { useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { cn } from "@/lib/format";

const STOPS: { id: string; icon: IconName; title: string; text: string; see: string[] }[] = [
  { id: "dashboard", icon: "home", title: "Dashboard", text: "The whole portfolio at a glance.", see: ["Releases coming up, ranked by risk", "What's blocked, waiting and ready", "Risk and approval trends"] },
  { id: "release", icon: "target", title: "A release", text: "Everything about one change in one place.", see: ["The 0–100 risk score and every reason", "Blast radius and similar past releases", "Policy results, approvals and the stage gate"] },
  { id: "approvals", icon: "users", title: "Approvals", text: "What's waiting for whom.", see: ["Requests for each role", "Who decided, when and why", "Segregation of duties in action"] },
  { id: "policies", icon: "shield", title: "Policies", text: "Your rules, checked automatically.", see: ["Each policy set to block, warn or off", "Thresholds such as risk appetite", "Which releases each policy stopped"] },
  { id: "audit", icon: "history", title: "Audit log", text: "Evidence that can't be quietly edited.", see: ["Every decision, by name", "The hash chain verified", "CAB packets and evidence packs"] },
  { id: "methodologies", icon: "layers", title: "Methodologies", text: "How each team delivers.", see: ["The eight built-ins and the builder", "Practices, weights and stage gates", "Conformance per change"] },
];

/** A guided list of what's in the live demo. */
export function DemoTour() {
  const [i, setI] = useState(0);
  const s = STOPS[i];
  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <ol role="tablist" aria-label="Demo screens" className="grid gap-1.5">
        {STOPS.map((x, j) => (
          <li key={x.id}>
            <button role="tab" aria-selected={i === j} onClick={() => setI(j)} className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-all", i === j ? "bg-white shadow-md ring-1 ring-azure-300" : "hover:bg-white/70")}>
              <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg transition-colors", i === j ? "bg-azure-600 text-white" : "bg-azure-50 text-azure-700")}><Icon name={x.icon} className="h-4 w-4" /></span>
              <span className="text-[14.5px] font-semibold text-slate-900">{x.title}</span>
              <span className="ml-auto text-[12px] text-slate-400">{j + 1}/{STOPS.length}</span>
            </button>
          </li>
        ))}
      </ol>
      <div key={s.id} className="riq-page relative overflow-hidden rounded-2xl bg-gradient-to-br from-navy-900 to-[#0c3a8a] p-6 text-white">
        <span aria-hidden className="riq-float pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-azure-400/30 blur-3xl" />
        <p className="relative text-[12px] font-semibold uppercase tracking-wider text-iq-300">Stop {i + 1} of {STOPS.length}</p>
        <p className="relative mt-1 text-[24px] font-bold">{s.title}</p>
        <p className="relative text-[15px] text-white/75">{s.text}</p>
        <ul className="riq-stagger relative mt-4 grid gap-2 sm:grid-cols-3">
          {s.see.map((x) => <li key={x} className="rounded-xl bg-white/10 p-3 text-[13.5px] ring-1 ring-white/15"><Icon name="check" className="mb-1 h-4 w-4 text-iq-300" />{x}</li>)}
        </ul>
        <div className="relative mt-5 flex gap-2">
          <button type="button" disabled={i === 0} onClick={() => setI(i - 1)} className="h-9 rounded-md px-3 text-[13px] ring-1 ring-white/30 transition-colors hover:bg-white/10 disabled:opacity-40">Back</button>
          <button type="button" disabled={i === STOPS.length - 1} onClick={() => setI(i + 1)} className="inline-flex h-9 items-center gap-1 rounded-md bg-white px-3 text-[13px] font-semibold text-navy-900 transition-colors hover:bg-azure-50 disabled:opacity-40">Next<Icon name="arrowRight" className="h-3.5 w-3.5" /></button>
        </div>
      </div>
    </div>
  );
}
