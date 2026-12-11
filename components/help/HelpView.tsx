"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/format";
import { Icon } from "../ui/Icon";
import { Card } from "../ui/primitives";
import { FAQ, type Faq } from "./faq";

/** Pages a visitor can open without entering the app; other links in answers show as plain text on the public site. */
const PUBLIC_PATH = /^\/(signin|signup|login|pricing|resources|product|solutions)?(\/|$|#)/;
/** Sections about running your own copy, left off the public site. */
const INTERNAL_SECTIONS = new Set(["running"]);

/**
 * Searchable FAQ grouped by topic. Deep links: /help#<section>-<question>. On the public site
 * (/resources/faq) it never links into the app: those links show as plain text.
 */
export function HelpView({ publicSite = false, supportEmail = null }: { publicSite?: boolean; supportEmail?: string | null } = {}) {
  const all = publicSite ? FAQ.filter((s) => !INTERNAL_SECTIONS.has(s.id)) : FAQ;
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());

  // Open the question named in the URL hash (e.g. /help#running-url)
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    setOpen(new Set([id]));
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ block: "start" });
    });
  }, []);

  const sections = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all;
    const hit = (f: Faq) => words.every((w) => `${f.q} ${f.a}`.toLowerCase().includes(w));
    return all.map((s) => ({ ...s, items: s.items.filter(hit) })).filter((s) => s.items.length);
  }, [q, all]);
  const searching = q.trim().length > 0;
  const toggle = (id: string) => setOpen((o) => {
    const n = new Set(o);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  return (
    <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-6 px-4 py-5 sm:px-6 lg:grid-cols-[220px_1fr]">
      <nav className="hidden lg:block" aria-label="Help topics">
        <div className={cn("sticky space-y-0.5", publicSite ? "top-24" : "top-16")}>
          {all.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              <Icon name={s.icon} className="h-3.5 w-3.5 text-slate-400" />
              {s.title}
            </a>
          ))}
        </div>
      </nav>

      <div className="min-w-0 space-y-5">
        <label className="flex h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-[14px] shadow-sm focus-within:border-azure-500 focus-within:ring-2 focus-within:ring-azure-100">
          <Icon name="search" className="h-4 w-4 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={publicSite ? "Search, e.g. approval, MFA, methodology" : "Search help, e.g. tunnel, approval, confidence"} aria-label="Search help" className="w-full bg-transparent outline-none placeholder:text-slate-400" />
          {searching && (
            <button onClick={() => setQ("")} aria-label="Clear search" className="text-slate-400 hover:text-slate-700">
              <Icon name="x" className="h-4 w-4" />
            </button>
          )}
        </label>

        {supportEmail && (
          <p className="flex flex-wrap items-center gap-x-1.5 rounded-xl bg-azure-50/70 px-4 py-2.5 text-[13px] text-slate-700 ring-1 ring-inset ring-azure-100">
            <Icon name="send" className="h-3.5 w-3.5 text-azure-600" />
            Can&apos;t find an answer? Email <a href={`mailto:${supportEmail}`} className="font-medium text-azure-700 underline-offset-2 hover:underline">{supportEmail}</a>{publicSite ? "." : " and tell us your organisation's name."}
          </p>
        )}

        {sections.length === 0 && (
          <Card className="px-5 py-8 text-center text-[13px] text-slate-500">
            Nothing matches &ldquo;{q}&rdquo;. Try a different word.
          </Card>
        )}

        {sections.map((s) => (
          <section key={s.id} id={s.id} className={publicSite ? "scroll-mt-24" : "scroll-mt-16"}>
            <h2 className="mb-2 flex items-center gap-2 text-[14px] font-semibold text-slate-900">
              <Icon name={s.icon} className="h-4 w-4 text-azure-600" />
              {s.title}
            </h2>
            <Card>
              <ul className="divide-y divide-slate-100">
                {s.items.map((f) => {
                  const id = `${s.id}-${f.id}`;
                  const isOpen = searching || open.has(id);
                  return (
                    <li key={id} id={id} className="scroll-mt-16">
                      <button onClick={() => toggle(id)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50">
                        <span className="flex-1 text-[13.5px] font-medium text-slate-900">{f.q}</span>
                        <Icon name="chevronDown" className={cn("h-4 w-4 shrink-0 text-slate-400 transition-transform", isOpen && "rotate-180")} />
                      </button>
                      {isOpen && <div className="px-5 pb-4"><Answer text={f.a} publicSite={publicSite} /></div>}
                    </li>
                  );
                })}
              </ul>
            </Card>
          </section>
        ))}

        {!searching && (
          <Link href="/resources/user-guide" className="riq-lift flex items-center gap-3 rounded-2xl bg-gradient-to-r from-azure-50 to-white px-5 py-4 text-[13px] text-slate-600 ring-1 ring-inset ring-azure-100">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-azure-600 text-white"><Icon name="file" className="h-4 w-4" /></span>
            <span className="flex-1"><span className="block text-[14px] font-semibold text-slate-900">Read the user guide</span>Step by step, from your first login to approvals, policies, connectors and billing. Printable as a PDF.</span>
            <Icon name="arrowRight" className="h-4 w-4 text-azure-600" />
          </Link>
        )}

        {!publicSite && <Card className="flex flex-wrap items-center gap-3 px-5 py-4 text-[13px] text-slate-600">
          <Icon name="help" className="h-4 w-4 text-azure-600" />
          <span className="flex-1">Still stuck? Run <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">.\deploy\start.ps1 -Check</code> for a health check, or read the full guides in the repository&apos;s <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">docs</code> folder.</span>
          <Link href="/audit" className="font-medium text-azure-700 hover:underline">Audit log</Link>
        </Card>}
      </div>
    </div>
  );
}

/** Renders the small markdown subset used in faq.ts and the user guide. Text only: never raw HTML. */
export function Answer({ text, publicSite }: { text: string; publicSite: boolean }) {
  const blocks = text.split(/\n\n+/);
  return (
    <div className="space-y-2.5 text-[13px] leading-relaxed text-slate-600">
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        if (lines.every((l) => /^- /.test(l))) return <ul key={i} className="list-disc space-y-1 pl-5 marker:text-slate-300">{lines.map((l, j) => <li key={j}>{inline(l.slice(2), publicSite)}</li>)}</ul>;
        if (lines.every((l) => /^\d+\. /.test(l))) return <ol key={i} className="list-decimal space-y-1 pl-5 marker:text-slate-400">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\d+\. /, ""), publicSite)}</li>)}</ol>;
        return <p key={i}>{inline(b, publicSite)}</p>;
      })}
    </div>
  );
}

function inline(s: string, publicSite = false): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(((?:\/|#)[^)\s]*)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = m.index;
    if (m[1] !== undefined) out.push(<strong key={k} className="font-semibold text-slate-800">{m[1]}</strong>);
    else if (m[2] !== undefined) out.push(<code key={k} className="rounded bg-slate-100 px-1 py-px font-mono text-[12px] text-slate-800">{m[2]}</code>);
    else if (m[4].startsWith("#")) out.push(<a key={k} href={m[4]} className="font-medium text-azure-700 hover:underline">{m[3]}</a>);
    else if (publicSite && !PUBLIC_PATH.test(m[4])) out.push(<strong key={k} className="font-semibold text-slate-800">{m[3]}</strong>);
    else out.push(<Link key={k} href={m[4]} className="font-medium text-azure-700 hover:underline">{m[3]}</Link>);
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out.map((n, i) => <Fragment key={i}>{n}</Fragment>);
}
