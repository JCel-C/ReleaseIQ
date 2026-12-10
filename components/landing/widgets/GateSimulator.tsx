"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";

type State = "pass" | "pending" | "fail";
const CHECKS: { id: string; label: string; kind: "policy" | "approval"; blocking: boolean }[] = [
  { id: "risk", label: "Risk within appetite (70 or less)", kind: "policy", blocking: true },
  { id: "review", label: "Every change peer-reviewed", kind: "policy", blocking: true },
  { id: "window", label: "Inside the change window", kind: "policy", blocking: false },
  { id: "eng", label: "Engineering lead", kind: "approval", blocking: true },
  { id: "sec", label: "Security", kind: "approval", blocking: true },
  { id: "cab", label: "Change Advisory Board", kind: "approval", blocking: true },
];
const NEXT: Record<State, State> = { pass: "pending", pending: "fail", fail: "pass" };

/** A release gate you can play with: click a check to cycle it through passed, waiting and failed. */
export function GateSimulator() {
  const [s, setS] = useState<Record<string, State>>({ risk: "pass", review: "pass", window: "pass", eng: "pass", sec: "pending", cab: "pending" });
  const failed = CHECKS.filter((c) => s[c.id] === "fail");
  const blocked = failed.filter((c) => c.blocking);
  const warned = failed.filter((c) => !c.blocking);
  const waiting = CHECKS.filter((c) => s[c.id] === "pending");
  const status = blocked.length ? "blocked" : waiting.length ? "waiting" : "ready";
  const tone = { blocked: "from-red-600 to-red-700", waiting: "from-amber-500 to-amber-600", ready: "from-iq-500 to-iq-700" }[status];
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="grid gap-4 sm:grid-cols-2">
        {(["policy", "approval"] as const).map((kind) => (
          <div key={kind} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
            <p className="px-1 pb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">{kind === "policy" ? "Policies" : "Approvals"}</p>
            <ul className="grid gap-1.5">
              {CHECKS.filter((c) => c.kind === kind).map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setS((x) => ({ ...x, [c.id]: NEXT[x[c.id]] }))} className="group flex w-full items-center gap-2.5 rounded-lg bg-white px-3 py-2.5 text-left text-[13.5px] ring-1 ring-slate-200 transition-all hover:-translate-y-0.5 hover:shadow-md hover:ring-azure-300">
                    <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors", s[c.id] === "pass" ? "bg-iq-100 text-iq-700" : s[c.id] === "pending" ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700")}>
                      <Icon name={s[c.id] === "pass" ? "check" : s[c.id] === "pending" ? "clock" : "x"} className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 text-slate-800">{c.label}{!c.blocking && <span className="ml-1 text-[11.5px] text-slate-400">(warns)</span>}</span>
                    <span className="text-[11.5px] text-slate-400 group-hover:text-azure-600">{s[c.id] === "pass" ? (kind === "policy" ? "Passes" : "Approved") : s[c.id] === "pending" ? "Waiting" : kind === "policy" ? "Fails" : "Rejected"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="text-[12px] text-slate-500 sm:col-span-2">Click a check to change it. In Release Steward these come from the assessment, your policies and the people on your team.</p>
      </div>
      <div aria-live="polite" className={cn("relative overflow-hidden rounded-xl bg-gradient-to-br p-5 text-white transition-colors duration-500", tone)}>
        <span aria-hidden className="riq-float pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-white/20 blur-2xl" />
        <p className="text-[11.5px] font-semibold uppercase tracking-wider text-white/80">Ready for production</p>
        <p key={status} className="riq-page mt-1 flex items-center gap-2 text-[26px] font-bold">
          <Icon name={status === "blocked" ? "block" : status === "waiting" ? "clock" : "checkCircle"} className="h-7 w-7" />
          {status === "blocked" ? "Blocked" : status === "waiting" ? "Waiting" : "Ready to release"}
        </p>
        <ul className="mt-3 space-y-1 text-[13px] text-white/90">
          {blocked.map((c) => <li key={c.id}>• {c.kind === "policy" ? `${c.label}: fails` : `${c.label} rejected`}</li>)}
          {waiting.map((c) => <li key={c.id}>• Waiting for {c.kind === "approval" ? `${c.label} sign-off` : c.label.toLowerCase()}</li>)}
          {warned.map((c) => <li key={c.id}>• Warning: {c.label.toLowerCase()}</li>)}
          {status === "ready" && !warned.length && <li>Every blocking policy passes and every approval is in.</li>}
        </ul>
      </div>
    </div>
  );
}
