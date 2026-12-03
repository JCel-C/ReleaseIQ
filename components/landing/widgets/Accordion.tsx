"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";

/** Questions that open one at a time, with a smooth height animation. */
export function Accordion({ items, initial = 0 }: { items: { title: string; body: ReactNode; meta?: ReactNode }[]; initial?: number | null }) {
  const [open, setOpen] = useState<number | null>(initial);
  return (
    <ul className="grid gap-2">
      {items.map((it, i) => {
        const on = open === i;
        return (
          <li key={it.title} className={cn("overflow-hidden rounded-2xl bg-white ring-1 transition-all duration-300", on ? "shadow-[0_20px_40px_-28px_rgba(11,31,58,0.4)] ring-azure-300" : "ring-slate-200 hover:ring-azure-200")}>
            <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : i)} className="flex w-full items-center gap-3 px-5 py-4 text-left">
              <span className="flex-1 text-[15.5px] font-semibold text-slate-900">{it.title}</span>
              {it.meta}
              <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-all duration-300", on ? "rotate-180 bg-azure-600 text-white" : "bg-slate-100 text-slate-500")}><Icon name="chevronDown" className="h-4 w-4" /></span>
            </button>
            <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out", on ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
              <div className="overflow-hidden">
                <div className="px-5 pb-4 text-[14px] leading-relaxed text-slate-600">{it.body}</div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
