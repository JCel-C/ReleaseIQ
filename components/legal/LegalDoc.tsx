import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_UPDATED } from "@/lib/legal";
import { Icon, type IconName } from "../ui/Icon";
import type { Block, LegalDocument, SubProcessor } from "./content";

const ICON: Record<LegalDocument["slug"], IconName> = { terms: "file", privacy: "shield", dpa: "layers", subprocessors: "server", security: "shield" };

/** Inline **bold** and [text](href). */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={m.index} className="font-semibold text-navy-900">{m[1]}</strong>);
    else if (m[3].startsWith("/") || m[3].startsWith("#")) out.push(<Link key={m.index} href={m[3]} className="font-medium text-azure-700 underline-offset-2 hover:underline">{m[2]}</Link>);
    else out.push(<a key={m.index} href={m[3]} className="font-medium text-azure-700 underline-offset-2 hover:underline">{m[2]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function BlockView({ b }: { b: Block }) {
  if (Array.isArray(b))
    return (
      <ul className="space-y-1.5 pl-1">
        {b.map((item, i) => (
          <li key={i} className="flex gap-2"><span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-azure-500" /><span>{inline(item)}</span></li>
        ))}
      </ul>
    );
  return <p>{inline(b)}</p>;
}

export const LEGAL_NAV: { slug: LegalDocument["slug"]; label: string }[] = [
  { slug: "terms", label: "Terms of Service" },
  { slug: "privacy", label: "Privacy Policy" },
  { slug: "dpa", label: "Data Processing Agreement" },
  { slug: "subprocessors", label: "Sub-processors" },
  { slug: "security", label: "Security" },
];

/** One legal document: heading, contents, sections; printable. */
export function LegalDoc({ doc, subProcessors }: { doc: LegalDocument; subProcessors?: SubProcessor[] }) {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-16 pt-10 sm:px-6 print:pt-0">
      <nav aria-label="Legal" className="mb-6 flex flex-wrap gap-1.5 print:hidden">
        {LEGAL_NAV.map((n) => (
          <Link key={n.slug} href={`/legal/${n.slug}`} aria-current={n.slug === doc.slug ? "page" : undefined} className={n.slug === doc.slug ? "rounded-full bg-gradient-to-r from-azure-600 to-[#0a4fb0] px-3 py-1 text-[12.5px] font-semibold text-white" : "rounded-full bg-white px-3 py-1 text-[12.5px] font-medium text-slate-600 ring-1 ring-slate-200 hover:text-azure-700 hover:ring-azure-300"}>{n.label}</Link>
        ))}
      </nav>
      <header className="flex items-start gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-azure-500 to-[#0a4fb0] text-white shadow-[0_10px_24px_-12px_rgba(10,79,176,0.6)] print:hidden"><Icon name={ICON[doc.slug]} className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-[30px] font-extrabold tracking-[-0.02em] text-navy-900 sm:text-[34px]">{doc.title}</h1>
          <p className="mt-1 text-[15px] text-slate-600">{doc.summary}</p>
          <p className="mt-1 text-[12.5px] text-slate-500">Last updated {LEGAL_UPDATED}</p>
        </div>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[220px_1fr]">
        {doc.sections.length > 2 && (
          <aside className="print:hidden">
            <div className="sticky top-24 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Contents</div>
              <ol className="space-y-1 text-[13px]">
                {doc.sections.map((s) => <li key={s.id}><a href={`#${s.id}`} className="text-slate-600 hover:text-azure-700">{s.heading}</a></li>)}
              </ol>
            </div>
          </aside>
        )}
        <article className={doc.sections.length > 2 ? "" : "lg:col-span-2"}>
          <div className="space-y-7 rounded-2xl bg-white p-6 text-[14.5px] leading-relaxed text-slate-700 shadow-[0_14px_34px_-26px_rgba(11,31,58,0.35)] ring-1 ring-slate-200 sm:p-8 print:shadow-none print:ring-0">
            {doc.sections.map((s) => (
              <section key={s.id} id={s.id} className="scroll-mt-24 space-y-3">
                <h2 className="text-[17px] font-bold text-navy-900">{s.heading}</h2>
                {s.body.map((b, i) => <BlockView key={i} b={b} />)}
              </section>
            ))}
            {subProcessors && (
              <section id="list" className="scroll-mt-24 space-y-3">
                <h2 className="text-[17px] font-bold text-navy-900">Current sub-processors</h2>
                <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200">
                  <table className="w-full min-w-[640px] text-left text-[13.5px]">
                    <thead className="bg-slate-50 text-[12px] uppercase tracking-wide text-slate-500">
                      <tr><th className="px-3 py-2 font-semibold">Provider</th><th className="px-3 py-2 font-semibold">What for</th><th className="px-3 py-2 font-semibold">Data</th><th className="px-3 py-2 font-semibold">Where</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {subProcessors.map((p) => (
                        <tr key={p.name} className="align-top"><td className="px-3 py-2.5 font-semibold text-navy-900">{p.name}</td><td className="px-3 py-2.5">{p.purpose}</td><td className="px-3 py-2.5">{p.data}</td><td className="px-3 py-2.5">{p.location}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
          <p className="mt-4 flex flex-wrap items-center gap-3 text-[12.5px] text-slate-500 print:hidden">
            <span>Need a signed copy for procurement? Ask us and we&apos;ll countersign.</span>
          </p>
        </article>
      </div>
    </div>
  );
}
