"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { cn } from "@/lib/format";
import type { AiState, Brief, EvidenceItem, StoredAnswer, StoredBrief } from "@/lib/assistant/types";
import { Icon } from "../ui/Icon";
import { Badge, Button, Card, CardHeader } from "../ui/primitives";
import { ago } from "./parts";

interface Loaded {
  state: AiState;
  brief: StoredBrief | null;
  answers: StoredAnswer[];
  evidence: EvidenceItem[];
}

const WHEN: Record<Brief["recommendations"][number]["when"], string> = {
  "before merge": "bg-violet-50 text-violet-700 ring-violet-600/20",
  "before deploy": "bg-azure-50 text-azure-700 ring-azure-600/20",
  "after deploy": "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
};

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = (await r?.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r?.ok || !j) throw new Error(j?.error ?? "Couldn't reach Release Steward. Try again.");
  return j;
}

/** Evidence labels as chips; hover shows what each points at, and work items / pipeline runs link out. */
function Cites({ ids, evidence }: { ids: string[]; evidence: EvidenceItem[] }) {
  if (!ids.length) return null;
  const by = new Map(evidence.map((e) => [e.id, e]));
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
      {ids.map((id) => {
        const e = by.get(id);
        const chip = <span title={e?.label ?? id} className="rounded bg-slate-100 px-1 py-px font-mono text-[10.5px] text-slate-600 ring-1 ring-inset ring-slate-200">{id}</span>;
        return e?.url ? <a key={id} href={e.url} target="_blank" rel="noreferrer" className="hover:opacity-80">{chip}</a> : <span key={id}>{chip}</span>;
      })}
    </span>
  );
}

/**
 * AI analysis for one release or pull request: a brief written by the organisation's AI provider from Release Steward's record of
 * the change, and questions answered from the same record. Advisory: scores and decisions stay the engine's.
 */
export function AssistantPanel({ slug, admin, className }: { slug: string; admin: boolean; className?: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"brief" | "ask" | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let live = true;
    setData(null);
    setErr(null);
    call<Loaded>(`/api/assistant/${encodeURIComponent(slug)}`).then((d) => live && setData(d), (e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [slug]);

  const brief = async (refresh: boolean) => {
    setBusy("brief");
    setErr(null);
    try {
      const r = await call<{ brief: StoredBrief }>(`/api/assistant/${encodeURIComponent(slug)}/brief`, { refresh });
      setData((d) => d && { ...d, brief: r.brief, state: { ...d.state, usedToday: d.state.usedToday + 1 } });
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };
  const ask = async () => {
    if (!q.trim()) return;
    setBusy("ask");
    setErr(null);
    try {
      const r = await call<{ answer: StoredAnswer }>(`/api/assistant/${encodeURIComponent(slug)}/ask`, { question: q });
      setData((d) => d && { ...d, answers: [r.answer, ...d.answers], state: { ...d.state, usedToday: d.state.usedToday + 1 } });
      setQ("");
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };

  const s = data?.state;
  const b = data?.brief;
  const usable = !!s?.configured && !!s.enabled;
  return (
    <Card className={className}>
      <CardHeader
        title={<span className="flex items-center gap-2">Ask Steward {s?.provider && <Badge className="bg-iq-50 text-iq-700 ring-iq-600/20">{s.provider.short}</Badge>}</span>}
        icon="sparkles"
        description="Written with your organisation's AI provider from this change's record: risk factors, work items, pipelines, policies and similar releases. It explains and advises; it never changes the score or the decision."
        action={usable && b ? <Button variant="ghost" icon="refresh" disabled={!!busy} onClick={() => brief(true)}>{busy === "brief" ? "Writing…" : "Rewrite"}</Button> : undefined}
      />
      <div className="space-y-4 p-5">
        {!data && !err && <p className="text-[13px] text-slate-500">Loading…</p>}
        {s && !s.configured && (
          <p className="text-[13px] text-slate-600">
            AI analysis uses your organisation&apos;s own AI provider key (Anthropic, OpenAI or Azure OpenAI), so the usage is billed to your account with that provider.{" "}
            {admin ? <Link href="/organisation#ai" className="font-medium text-azure-700 hover:underline">Add your key under Organisation</Link> : "An admin can add it under Organisation."}
          </p>
        )}
        {s && s.configured && !s.enabled && (
          <p className="text-[13px] text-slate-600">
            AI analysis is off for your organisation. It sends this change&apos;s record to {s.provider?.providerName ?? "your AI provider"} to write the analysis.{" "}
            {admin ? <Link href="/organisation#ai" className="font-medium text-azure-700 hover:underline">Turn it on under Organisation</Link> : "An admin can turn it on under Organisation."}
          </p>
        )}

        {usable && !b && (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ai" icon="sparkles" disabled={!!busy} onClick={() => brief(false)}>{busy === "brief" ? "Writing the brief… (up to a minute)" : "Write an AI brief"}</Button>
            <span className="text-[12px] text-slate-500">{s!.usedToday} of {s!.dailyLimit} AI requests used today</span>
          </div>
        )}

        {b && (
          <div className="space-y-4">
            {!b.current && <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800 ring-1 ring-inset ring-amber-600/20">The change was re-assessed after this brief was written. Rewrite it to include the latest.</div>}
            <div>
              <p className="text-[14.5px] font-semibold text-navy-900">{b.brief.headline}</p>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-slate-700">{b.brief.summary}</p>
            </div>
            {b.brief.risks.length > 0 && (
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Risks</h4>
                <ul className="mt-2 space-y-2">
                  {b.brief.risks.map((r, i) => (
                    <li key={i} className="text-[13px] text-slate-700"><strong className="font-semibold text-slate-900">{r.title}.</strong> {r.explanation}<Cites ids={r.evidence} evidence={[...b.evidence, ...data!.evidence]} /></li>
                  ))}
                </ul>
              </div>
            )}
            {b.brief.recommendations.length > 0 && (
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Recommendations</h4>
                <ul className="mt-2 space-y-2">
                  {b.brief.recommendations.map((r, i) => (
                    <li key={i} className="flex gap-2 text-[13px] text-slate-700">
                      <Badge className={cn("mt-px h-fit", WHEN[r.when])}>{r.when}</Badge>
                      <span><strong className="font-semibold text-slate-900">{r.action}</strong> {r.why}<Cites ids={r.evidence} evidence={[...b.evidence, ...data!.evidence]} /></span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {b.brief.reviewerQuestions.length > 0 && (
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Questions for the reviewer</h4>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-slate-700">{b.brief.reviewerQuestions.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            )}
            {b.brief.caveats.length > 0 && <p className="text-[12px] text-slate-500"><strong className="font-medium">What the record doesn&apos;t show:</strong> {b.brief.caveats.join(" ")}</p>}
            <p className="text-[11.5px] text-slate-400">AI-generated by {b.model} for {b.actor}, {ago(b.createdAt)}. Check it before relying on it.</p>
          </div>
        )}

        {usable && (
          <div className="border-t border-slate-100 pt-4">
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
              <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder="Ask about this change, e.g. What could break for customers?" className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-azure-300 focus:ring-2 focus:ring-azure-100" />
              <Button type="submit" variant="primary" icon="send" disabled={!!busy || !q.trim()}>{busy === "ask" ? "Thinking…" : "Ask"}</Button>
            </form>
            {data!.answers.length > 0 && (
              <ul className="mt-3 space-y-3">
                {data!.answers.map((a) => (
                  <li key={a.id} className="rounded-xl bg-slate-50 px-3.5 py-3 ring-1 ring-inset ring-slate-100">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500"><Icon name="help" className="h-3.5 w-3.5" />{a.question}</div>
                    <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-slate-800">{a.answer}<Cites ids={a.evidence} evidence={data!.evidence} /></p>
                    <div className="mt-1 text-[11px] text-slate-400">AI-generated · {a.actor} · {ago(a.createdAt)}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {err && <p role="alert" className="text-[12.5px] text-red-700">{err}</p>}
      </div>
    </Card>
  );
}
