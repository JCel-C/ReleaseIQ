"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/format";
import { Answer } from "../help/HelpView";
import { Icon } from "../ui/Icon";
import { Card } from "../ui/primitives";
import { GUIDE, PATHS, ROLES, type Role } from "./guide";

const KEY = "riq_guide_role";
const byId = new Map(GUIDE.map((c) => [c.id, c]));

/**
 * The user guide: pick your role for a suggested reading order, a sticky table of contents, and
 * every chapter on one page (so it prints as one PDF). Deep links: #<chapter> and #<chapter>-<section>.
 */
export function GuideView({ supportEmail }: { supportEmail: string | null }) {
  const [role, setRole] = useState<Role | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved && ROLES.some((r) => r.id === saved)) setRole(saved as Role);
    } catch {}
  }, []);
  const choose = (r: Role) => {
    const next = role === r ? null : r;
    setRole(next);
    try {
      if (next) localStorage.setItem(KEY, next);
      else localStorage.removeItem(KEY);
    } catch {}
  };
  const path = role ? PATHS[role] : [];

  return (
    <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-8 px-4 pb-10 sm:px-6 lg:grid-cols-[230px_1fr] print:block print:px-0">
      <nav className="hidden lg:block print:hidden" aria-label="Guide contents">
        <div className="sticky top-24 space-y-0.5">
          <p className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Contents</p>
          {GUIDE.map((c, i) => (
            <a key={c.id} href={`#${c.id}`} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-slate-100 hover:text-slate-900", path.includes(c.id) ? "font-medium text-azure-800" : "text-slate-600")}>
              <span className="w-4 text-right text-[11px] tabular-nums text-slate-400">{i + 1}</span>
              {c.title}
            </a>
          ))}
          <button type="button" onClick={() => window.print()} className="mt-4 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium text-azure-700 hover:bg-azure-50">
            <Icon name="download" className="h-3.5 w-3.5" /> Print or save as PDF
          </button>
        </div>
      </nav>

      <div className="min-w-0 space-y-8">
        <section aria-labelledby="start-here" className="print:hidden">
          <h2 id="start-here" className="text-[15px] font-semibold text-slate-900">Where should I start?</h2>
          <p className="mt-1 text-[13.5px] text-slate-600">Choose what you do, and we&apos;ll suggest which chapters to read first. Everyone else can read straight through.</p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {ROLES.map((r) => (
              <button key={r.id} type="button" aria-pressed={role === r.id} onClick={() => choose(r.id)} className={cn("riq-lift rounded-xl px-3.5 py-3 text-left ring-1 ring-inset transition-colors", role === r.id ? "bg-azure-50 ring-2 ring-azure-500" : "bg-white ring-slate-200 hover:ring-azure-300")}>
                <span className="block text-[13.5px] font-semibold text-slate-900">{r.title}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-slate-500">{r.text}</span>
              </button>
            ))}
          </div>
          {role && (
            <ol className="mt-3 flex flex-wrap gap-2" aria-label="Suggested reading order">
              {path.map((id, i) => (
                <li key={id}>
                  <a href={`#${id}`} className="inline-flex items-center gap-2 rounded-full bg-azure-600 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-azure-700">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/25 text-[10.5px]">{i + 1}</span>
                    {byId.get(id)?.title}
                  </a>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="lg:hidden print:hidden">
          <details className="rounded-xl bg-white px-4 py-3 ring-1 ring-inset ring-slate-200">
            <summary className="cursor-pointer text-[13.5px] font-semibold text-slate-900">Contents</summary>
            <ol className="mt-2 space-y-1 text-[13px]">
              {GUIDE.map((c, i) => <li key={c.id}><a href={`#${c.id}`} className="text-azure-700 hover:underline">{i + 1}. {c.title}</a></li>)}
            </ol>
          </details>
        </div>

        {GUIDE.map((c, i) => (
          <section key={c.id} id={c.id} className="scroll-mt-24 print:break-inside-avoid-page">
            <div className="mb-3 flex items-start gap-3">
              <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm", path.includes(c.id) ? "bg-gradient-to-br from-iq-500 to-azure-600" : "bg-gradient-to-br from-azure-500 to-navy-800")}>
                <Icon name={c.icon} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-[20px] font-bold tracking-tight text-navy-900"><span className="mr-1.5 text-slate-400">{i + 1}.</span>{c.title}</h2>
                <p className="text-[13.5px] text-slate-600">{c.summary}</p>
              </div>
            </div>
            <Card className="divide-y divide-slate-100 print:shadow-none">
              {c.sections.map((s) => (
                <div key={s.id} id={`${c.id}-${s.id}`} className="scroll-mt-24 px-5 py-4">
                  <h3 className="mb-2 text-[14.5px] font-semibold text-slate-900">{s.title}</h3>
                  <Answer text={s.text} publicSite />
                </div>
              ))}
            </Card>
          </section>
        ))}

        {supportEmail && (
          <p className="flex flex-wrap items-center gap-x-1.5 rounded-xl bg-azure-50/70 px-4 py-3 text-[13px] text-slate-700 ring-1 ring-inset ring-azure-100">
            <Icon name="send" className="h-3.5 w-3.5 text-azure-600" />
            Still stuck? Email <a href={`mailto:${supportEmail}`} className="font-medium text-azure-700 underline-offset-2 hover:underline">{supportEmail}</a> and tell us your organisation&apos;s name.
          </p>
        )}
      </div>
    </div>
  );
}
