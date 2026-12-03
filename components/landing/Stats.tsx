"use client";

import { useState } from "react";
import { CountUp } from "@/components/motion/CountUp";
import { Reveal } from "@/components/motion/Reveal";
import { cn } from "@/lib/format";

const STATS = [
  { value: "98%", label: "Compliance visibility", detail: "Share of changes checked against your policies and methodology before release." },
  { value: "84", label: "Release health index", detail: "The inverse of average release risk across your portfolio: higher is healthier." },
  { value: "100%", label: "Evidence coverage", detail: "Every release gets a CAB packet and an evidence pack with a SHA-256 manifest." },
  { value: "12 min", label: "Average approval time", detail: "From a change being ready to the last required sign-off." },
];

/** Headline figures; hover or focus one to see what it measures. */
export function Stats() {
  const [active, setActive] = useState<number | null>(null);
  return (
    <Reveal>
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-azure-50/90 via-white to-azure-50/90 ring-1 ring-azure-100 shadow-[0_24px_48px_-32px_rgba(11,31,58,0.35)]">
        <div className="grid grid-cols-2 lg:grid-cols-4">
          {STATS.map((s, i) => (
            <button
              key={s.label}
              type="button"
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className={cn("group relative px-4 py-6 text-center transition-colors duration-300 sm:py-7", i > 0 && "lg:border-l", i % 2 === 1 && "border-l", i > 1 && "border-t lg:border-t-0", "border-azure-100", active === i && "bg-white")}
            >
              <span aria-hidden className={cn("absolute inset-x-6 top-0 h-0.5 origin-center rounded-full bg-gradient-to-r from-iq-500 to-azure-600 transition-transform duration-500", active === i ? "scale-x-100" : "scale-x-0")} />
              <span className="block text-[34px] font-bold leading-none tracking-tight text-azure-800 transition-transform duration-300 group-hover:scale-105 sm:text-[44px]"><CountUp value={s.value} duration={1300} /></span>
              <span className="mt-2 block text-[14px] text-slate-700 sm:text-[15.5px]">{s.label}</span>
              <span className={cn("mx-auto block max-w-[240px] overflow-hidden text-[12.5px] leading-snug text-slate-500 transition-all duration-300", active === i ? "mt-2 max-h-20 opacity-100" : "max-h-0 opacity-0")}>{s.detail}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-center text-[11.5px] text-slate-400">Illustrative figures. Once you connect a repository, your dashboard shows your own.</p>
    </Reveal>
  );
}
