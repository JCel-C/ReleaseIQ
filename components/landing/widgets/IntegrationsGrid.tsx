"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import { INTEGRATION_DETAILS } from "../overviews";

const CATEGORIES = ["All", ...new Set(INTEGRATION_DETAILS.map((d) => d.category))];

/** Every integration, filterable by kind; open one to see what it reads and how to connect it. */
export function IntegrationsGrid() {
  const [cat, setCat] = useState("All");
  const [open, setOpen] = useState<string | null>("github");
  const shown = INTEGRATION_DETAILS.filter((d) => cat === "All" || d.category === cat);
  return (
    <div>
      <div role="tablist" aria-label="Kind" className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button key={c} role="tab" aria-selected={c === cat} onClick={() => setCat(c)} className={cn("h-9 rounded-full px-4 text-[13.5px] font-medium ring-1 ring-inset transition-all", c === cat ? "bg-azure-600 text-white ring-azure-600 shadow-md shadow-azure-600/25" : "bg-white text-slate-700 ring-slate-300 hover:-translate-y-0.5 hover:ring-azure-400")}>{c}</button>
        ))}
      </div>
      <ul key={cat} className="riq-stagger mt-5 grid gap-3 md:grid-cols-2">
        {shown.map((d) => {
          const on = open === d.id;
          return (
            <li key={d.id} className={cn("rounded-2xl bg-white ring-1 transition-all duration-300", on ? "shadow-[0_20px_40px_-28px_rgba(11,31,58,0.45)] ring-azure-300" : "ring-slate-200 hover:-translate-y-0.5 hover:ring-azure-200 hover:shadow-md")}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : d.id)} className="flex w-full items-center gap-3 p-4 text-left">
                <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-all duration-300", on ? "bg-azure-600 text-white shadow-lg shadow-azure-600/30" : "bg-azure-50 text-azure-700")}><Icon name={d.icon} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[16px] font-semibold text-slate-900">{d.name}{d.soon && <span className="rounded-full bg-amber-100 px-2 text-[10.5px] font-semibold uppercase text-amber-800">Soon</span>}</span>
                  <span className="block text-[12.5px] text-slate-500">{d.category}</span>
                </span>
                <Icon name="chevronDown" className={cn("h-4 w-4 text-slate-400 transition-transform duration-300", on && "rotate-180")} />
              </button>
              <div className={cn("grid transition-[grid-template-rows] duration-300", on ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                <div className="overflow-hidden">
                  <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
                    <div>
                      <p className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">What Release Steward reads</p>
                      <p className="mt-1 text-[13.5px] text-slate-700">{d.reads}</p>
                    </div>
                    <div>
                      <p className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">{d.soon ? "Status" : "How to connect"}</p>
                      <ol className="mt-1 space-y-1">
                        {d.connect.map((c, i) => <li key={c} className="flex gap-2 text-[13.5px] text-slate-700"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600">{i + 1}</span>{c}</li>)}
                      </ol>
                    </div>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
