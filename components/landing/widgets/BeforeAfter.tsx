"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";

/** A switch between how things work today and with Release Steward. */
export function BeforeAfter({ before, after }: { before: string[]; after: string[] }) {
  const [withIt, setWithIt] = useState(true);
  const list = withIt ? after : before;
  return (
    <div>
      <div role="tablist" aria-label="Compare" className="inline-flex rounded-full bg-slate-100 p-1 ring-1 ring-slate-200">
        {[{ v: false, t: "Today" }, { v: true, t: "With Release Steward" }].map((o) => (
          <button key={o.t} role="tab" aria-selected={withIt === o.v} onClick={() => setWithIt(o.v)} className={cn("h-9 rounded-full px-5 text-[13.5px] font-semibold transition-all duration-300", withIt === o.v ? (o.v ? "bg-azure-600 text-white shadow-md shadow-azure-600/30" : "bg-white text-slate-900 shadow") : "text-slate-600 hover:text-slate-900")}>{o.t}</button>
        ))}
      </div>
      <ul key={String(withIt)} className="riq-stagger mt-4 grid gap-2 sm:grid-cols-3">
        {list.map((x) => (
          <li key={x} className={cn("flex gap-3 rounded-2xl p-4 text-[14px] ring-1", withIt ? "bg-white text-slate-800 ring-azure-200" : "bg-slate-50 text-slate-600 ring-slate-200")}>
            <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full", withIt ? "bg-iq-100 text-iq-700" : "bg-red-50 text-red-600")}><Icon name={withIt ? "check" : "alert"} className="h-4 w-4" /></span>
            {x}
          </li>
        ))}
      </ul>
    </div>
  );
}
