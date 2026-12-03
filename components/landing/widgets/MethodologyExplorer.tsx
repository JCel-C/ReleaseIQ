"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import { METHODOLOGIES } from "@/lib/methodology";

/** The real built-in methodology definitions: pick one to see its practices, weights and gates. */
export function MethodologyExplorer() {
  const [id, setId] = useState(METHODOLOGIES[0].id);
  const m = METHODOLOGIES.find((x) => x.id === id)!;
  return (
    <div>
      <div role="tablist" aria-label="Methodologies" className="flex flex-wrap gap-1.5">
        {METHODOLOGIES.map((x) => (
          <button key={x.id} role="tab" aria-selected={x.id === id} onClick={() => setId(x.id)} className={cn("h-9 rounded-full px-4 text-[13.5px] font-medium ring-1 ring-inset transition-all", x.id === id ? "bg-azure-600 text-white ring-azure-600 shadow-md shadow-azure-600/25" : "bg-white text-slate-700 ring-slate-300 hover:-translate-y-0.5 hover:ring-azure-400")}>{x.short}</button>
        ))}
        <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-dashed border-slate-300 px-4 text-[13.5px] text-slate-500"><Icon name="plus" className="h-3.5 w-3.5" />Your own</span>
      </div>
      <div key={m.id} className="riq-page mt-4 grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
          <p className="text-[17px] font-semibold text-slate-900">{m.name}</p>
          <p className="mt-0.5 text-[13.5px] text-slate-600">{m.summary}</p>
          <ul className="riq-stagger mt-3 grid gap-1.5">
            {m.practices.map((p) => (
              <li key={p.id} className="flex items-start gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
                <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-iq-600" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-medium text-slate-900">{p.name}</span>
                  <span className="block text-[12.5px] text-slate-500">{p.why}</span>
                </span>
                {p.weight !== 1 && <span className="rounded bg-azure-50 px-1.5 py-0.5 text-[11px] text-azure-700">×{p.weight}</span>}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl bg-gradient-to-b from-navy-900 to-[#0c3a8a] p-5 text-white">
          <p className="text-[11.5px] font-semibold uppercase tracking-wider text-iq-300">Stage gates</p>
          {m.gates.length ? (
            <ol className="mt-3 space-y-3">
              {m.gates.map((g, i) => (
                <li key={g.id} className="relative flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15 text-[12px] font-semibold ring-1 ring-white/30">{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold">{g.name}</span>
                    <span className="block text-[12px] text-white/70">
                      {[g.requires.approvals?.length ? `${g.requires.approvals.join(", ")} sign-off` : null, g.requires.environment ? `deployed to ${g.requires.environment}` : null, g.requires.pipeline ? "pipelines pass" : null, g.requires.traced !== undefined ? `${Math.round(g.requires.traced * 100)}% traced to work items` : null, g.requires.practices?.length ? `${g.requires.practices.length} practice${g.requires.practices.length === 1 ? "" : "s"} met` : null].filter(Boolean).join(" · ") || "No extra requirements"}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-[13px] text-white/75">No gates in this one. Add gates such as &quot;Ready for UAT&quot; and &quot;Ready for production&quot; to your own methodology.</p>
          )}
          {m.requiredApprovals.length > 0 && <p className="mt-4 border-t border-white/15 pt-3 text-[12.5px] text-white/80">Always needs: {m.requiredApprovals.join(", ")}</p>}
        </div>
      </div>
    </div>
  );
}
