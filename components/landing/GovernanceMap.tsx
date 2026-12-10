"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Logo } from "@/components/shell/Logo";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import { INTEGRATIONS, PILLARS, ROLES, type IntegrationId, type PillarId, type RoleId } from "./content";
import { RequestDemoButton } from "./RequestDemo";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * The hero diagram, live. Every tool tile looks the same; the ones that matter to the current
 * selection get a blue tint and data flowing along their line.
 * leaders at the top, the Release Steward governance layer in the middle, the
 * tools it reads at the bottom. Pick a role to see what it gets, a pillar to see how it works, or a
 * tool to see what Release Steward reads from it. Until someone interacts it tours the roles by itself.
 * Links like /#role-ciso and /#pillar-audit (from the top menus) open the matching view.
 */
export function GovernanceMap() {
  const [role, setRole] = useState<RoleId>("cio");
  const [pillar, setPillar] = useState<PillarId | null>(null);
  const [hoverTool, setHoverTool] = useState<IntegrationId | null>(null);
  const [touched, setTouched] = useState(false);
  const [paused, setPaused] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);

  // Tour the roles until someone picks something.
  useEffect(() => {
    if (touched || paused || reduced()) return;
    const t = setInterval(() => setRole((r) => ROLES[(ROLES.findIndex((x) => x.id === r) + 1) % ROLES.length].id), 4200);
    return () => clearInterval(t);
  }, [touched, paused]);

  // Deep links from the menus: #role-cio, #pillar-risk.
  const fromHash = useCallback(() => {
    const h = window.location.hash.slice(1);
    const r = ROLES.find((x) => `role-${x.id}` === h);
    const p = PILLARS.find((x) => `pillar-${x.id}` === h);
    if (!r && !p) return;
    setTouched(true);
    if (r) {
      setRole(r.id);
      setPillar(null);
    }
    if (p) setPillar(p.id);
    root.current?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "center" });
  }, []);
  useEffect(() => {
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [fromHash]);

  const pickRole = (id: RoleId) => {
    setTouched(true);
    setRole(id);
    setPillar(null);
  };
  const pickPillar = (id: PillarId) => {
    setTouched(true);
    setPillar((p) => (p === id ? null : id));
  };

  const r = ROLES.find((x) => x.id === role)!;
  const p = pillar ? PILLARS.find((x) => x.id === pillar)! : null;
  const litPillars = new Set<PillarId>(p ? [p.id] : r.pillars);
  const litTools = new Set<IntegrationId>(hoverTool ? [hoverTool] : (p ? p.integrations : r.pillars.flatMap((id) => PILLARS.find((x) => x.id === id)!.integrations)));
  const tool = hoverTool ? INTEGRATIONS.find((x) => x.id === hoverTool)! : null;

  // A soft light follows the pointer across the governance layer.
  const onMove = (e: React.MouseEvent) => {
    const el = layer.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - b.left}px`);
    el.style.setProperty("--my", `${e.clientY - b.top}px`);
  };

  return (
    <div ref={root} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} className="relative">
      {/* Leaders */}
      <div role="tablist" aria-label="Who is it for" className="relative grid grid-cols-2 gap-1 rounded-2xl bg-white/80 p-1.5 shadow-[0_18px_40px_-24px_rgba(11,31,58,0.35)] ring-1 ring-slate-200/80 backdrop-blur sm:grid-cols-4">
        {ROLES.map((x) => {
          const on = x.id === role && !p;
          return (
            <button
              key={x.id}
              id={`role-${x.id}`}
              role="tab"
              aria-selected={x.id === role}
              onClick={() => pickRole(x.id)}
              className={cn("group relative flex flex-col items-center rounded-xl px-2 py-3 text-center transition-all duration-300 scroll-mt-28", on ? "bg-gradient-to-b from-azure-50 to-white shadow-sm ring-1 ring-azure-200" : x.id === role ? "bg-slate-50" : "hover:-translate-y-0.5 hover:bg-slate-50")}
            >
              <Icon name={x.icon} className={cn("h-5 w-5 transition-all duration-300", x.id === role ? "scale-110 text-azure-600" : "text-azure-700/80 group-hover:scale-110 group-hover:text-azure-600")} />
              <span className="mt-1 text-[15px] font-bold tracking-tight text-navy-900">{x.title}</span>
              <span className="text-[11.5px] leading-tight text-slate-500">{x.focus}</span>
              {x.id === role && !touched && !paused && <span aria-hidden className="riq-progress absolute inset-x-3 bottom-1 h-0.5 origin-left rounded-full bg-azure-500" />}
            </button>
          );
        })}
      </div>

      <Flow className="mx-auto h-9 w-6" lit />

      {/* Release Steward */}
      <div
        ref={layer}
        onMouseMove={onMove}
        className="riq-spot group/layer relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 p-5 text-white shadow-[0_30px_60px_-28px_rgba(10,60,160,0.75)] ring-1 ring-white/10"
      >
        <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rotate-12 bg-gradient-to-br from-azure-400/40 to-transparent blur-xl" />
        <div className="relative flex items-center justify-center gap-2.5">
          <Logo className="h-8 w-8" />
          <span className="text-[22px] font-bold tracking-tight">Release Steward</span>
        </div>
        <p className="relative text-center text-[14px] text-white/80">Release governance layer</p>
        <div role="tablist" aria-label="How it works" className="relative mt-4 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {PILLARS.map((x) => {
            const lit = litPillars.has(x.id);
            return (
              <button
                key={x.id}
                id={`pillar-${x.id}`}
                role="tab"
                aria-selected={pillar === x.id}
                onClick={() => pickPillar(x.id)}
                className={cn(
                  "group relative flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 transition-all duration-300 scroll-mt-28",
                  pillar === x.id ? "bg-white text-navy-900 shadow-lg shadow-black/20" : lit ? "bg-white/15 ring-1 ring-white/30" : "text-white/70 hover:bg-white/10 hover:text-white",
                )}
              >
                {lit && pillar !== x.id && <span aria-hidden className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-iq-300"><span className="riq-ping absolute inset-0 rounded-full bg-iq-300" /></span>}
                <Icon name={x.icon} className={cn("h-6 w-6 transition-transform duration-300 group-hover:scale-110", pillar === x.id && "text-azure-700")} />
                <span className="text-[13.5px] font-semibold">{x.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Branches lit={INTEGRATIONS.map((t) => litTools.has(t.id))} />

      {/* Tools */}
      <ul aria-label="Connects to" className="grid grid-cols-3 gap-1.5 rounded-2xl bg-white/80 p-1.5 shadow-[0_18px_40px_-24px_rgba(11,31,58,0.35)] ring-1 ring-slate-200/80 backdrop-blur sm:grid-cols-6">
        {INTEGRATIONS.map((t) => {
          const lit = litTools.has(t.id);
          return (
            <li key={t.id}>
              <button
                type="button"
                onMouseEnter={() => setHoverTool(t.id)}
                onMouseLeave={() => setHoverTool(null)}
                onFocus={() => setHoverTool(t.id)}
                onBlur={() => setHoverTool(null)}
                aria-describedby="tool-detail"
                className={cn("group relative flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2.5 ring-1 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md", lit ? "bg-azure-50 ring-azure-200" : "bg-white ring-slate-200 hover:ring-azure-200")}
              >
                <Icon name={t.icon} className={cn("h-5 w-5 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:scale-110", lit ? "text-azure-700" : "text-slate-600 group-hover:text-azure-700")} />
                <span className="text-[12px] font-semibold leading-tight text-slate-800">{t.short}</span>
                {t.soon && <span className="absolute -top-1.5 right-0.5 rounded-full bg-amber-100 px-1.5 text-[9.5px] font-semibold uppercase tracking-wide text-amber-800">Soon</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {/* What the current selection means */}
      <div aria-live="polite" id="tool-detail" className="mt-3 min-h-[148px] rounded-2xl bg-white p-4 shadow-[0_18px_40px_-28px_rgba(11,31,58,0.4)] ring-1 ring-slate-200">
        {tool ? (
          <div key={`t-${tool.id}`} className="riq-page">
            <p className="text-[11.5px] font-semibold uppercase tracking-wider text-azure-700">{tool.name}{tool.soon ? " · coming soon" : ""}</p>
            <p className="mt-1 text-[14px] text-slate-700"><span className="font-semibold text-slate-900">What Release Steward reads: </span>{tool.reads}.</p>
            <p className="mt-1 text-[12.5px] text-slate-500">Read-only by default. Tokens are encrypted and never shown again.</p>
          </div>
        ) : p ? (
          <div key={`p-${p.id}`} className="riq-page">
            <p className="text-[11.5px] font-semibold uppercase tracking-wider text-azure-700">{p.title}</p>
            <p className="mt-0.5 text-[15px] font-semibold text-slate-900">{p.headline}</p>
            <ul className="mt-1.5 space-y-1">
              {p.points.map((x) => <li key={x} className="flex gap-2 text-[13px] text-slate-600"><Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-iq-600" />{x}</li>)}
            </ul>
            <Link href={`/product/${p.id}`} className="group mt-2 inline-flex items-center gap-1 text-[13px] font-semibold text-azure-700 hover:text-azure-800">More about {p.title.toLowerCase()}<Icon name="arrowRight" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></Link>
          </div>
        ) : (
          <div key={`r-${r.id}`} className="riq-page">
            <p className="text-[11.5px] font-semibold uppercase tracking-wider text-azure-700">For the {r.title} · {r.focus}</p>
            <p className="mt-0.5 text-[14px] text-slate-800">{r.pitch}</p>
            <ul className="mt-1.5 space-y-1">
              {r.gets.map((x) => <li key={x} className="flex gap-2 text-[13px] text-slate-600"><Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-iq-600" />{x}</li>)}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              <Link href={`/solutions/${r.id}`} className="group inline-flex items-center gap-1 text-[13px] font-semibold text-azure-700 hover:text-azure-800">Release Steward for the {r.title}<Icon name="arrowRight" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></Link>
              <RequestDemoButton source={`map-${r.id}`} role={r.demoRole} size="sm" label={`Book a ${r.title} walkthrough`} className="h-8 px-3 text-[12.5px]" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** A short vertical connector with data flowing down it. */
function Flow({ className, lit }: { className?: string; lit?: boolean }) {
  return (
    <svg viewBox="0 0 24 36" className={className} aria-hidden>
      <line x1="12" y1="0" x2="12" y2="30" stroke="#0078d4" strokeOpacity={lit ? 0.25 : 0.12} strokeWidth="2" />
      <line x1="12" y1="0" x2="12" y2="30" stroke="#0078d4" strokeWidth="2" className="riq-flow" />
      <path d="M7 27 12 33 17 27" fill="none" stroke="#0078d4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Lines from the governance layer to each tool; the ones that matter right now carry data. */
function Branches({ lit }: { lit: boolean[] }) {
  const n = lit.length;
  const xs = lit.map((_, i) => ((i + 0.5) / n) * 600);
  return (
    <>
      <Flow className="mx-auto h-9 w-6 sm:hidden" lit />
      <svg viewBox="0 0 600 44" preserveAspectRatio="none" className="hidden h-11 w-full sm:block" aria-hidden>
        <line x1="300" y1="0" x2="300" y2="16" stroke="#0078d4" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <line x1={xs[0]} y1="16" x2={xs[n - 1]} y2="16" stroke="#0078d4" strokeOpacity="0.35" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {xs.map((x, i) => (
          <g key={i}>
            <line x1={x} y1="16" x2={x} y2="42" stroke={lit[i] ? "#0078d4" : "#94a3b8"} strokeOpacity={lit[i] ? 0.35 : 0.35} strokeWidth="2" vectorEffect="non-scaling-stroke" />
            {lit[i] && <line x1={x} y1="16" x2={x} y2="42" stroke="#0078d4" strokeWidth="2" vectorEffect="non-scaling-stroke" className="riq-flow riq-flow-up" />}
            {lit[i] && <path d={`M${x} 42 V16 H300 V0`} pathLength={1} fill="none" stroke="#00b7a8" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="riq-pulse" style={{ animationDelay: `${i * 0.25}s` }} />}
          </g>
        ))}
      </svg>
    </>
  );
}
