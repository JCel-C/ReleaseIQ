"use client";

import { useEffect, useMemo, useState } from "react";
import { demoMemory, featuresFromMock } from "@/lib/memory/demo";
import { findSimilar, historicalInsight } from "@/lib/memory/similarity";
import type { OutcomeStatus, ReleaseFeatures, SimilarityResult, SimilarRelease } from "@/lib/memory/types";
import { cn } from "@/lib/format";
import type { Release } from "@/lib/types";
import { Icon } from "../ui/Icon";
import { Badge, Card, CardHeader } from "../ui/primitives";

const OUTCOME: Record<OutcomeStatus | "unknown", { label: string; cls: string }> = {
  success: { label: "Succeeded", cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" },
  degraded: { label: "Degraded", cls: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  hotfixed: { label: "Hotfixed", cls: "bg-orange-50 text-orange-700 ring-orange-600/20" },
  rolled_back: { label: "Rolled back", cls: "bg-red-50 text-red-700 ring-red-600/20" },
  incident: { label: "Incident", cls: "bg-red-50 text-red-700 ring-red-600/20" },
  not_deployed: { label: "Not deployed", cls: "bg-slate-50 text-slate-600 ring-slate-300" },
  unknown: { label: "Outcome unknown", cls: "bg-slate-50 text-slate-500 ring-slate-300" },
};
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const catList = (f: ReleaseFeatures) => Object.entries(f.categories).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, v]) => `${k} (${v})`).join(", ") || "none";

export function SimilarReleases({ release, riskScore, recommendation }: { release: Release; riskScore: number; recommendation: string }) {
  const features = useMemo(() => featuresFromMock(release, riskScore), [release, riskScore]);
  const demo = useMemo<SimilarityResult>(() => {
    const similar = findSimilar(features, demoMemory, { excludeReleaseId: release.id });
    return { origin: "demo", target: { service: release.service, tag: release.version }, similar, insight: historicalInsight(similar, demoMemory) };
  }, [features, release]);
  const [result, setResult] = useState<SimilarityResult>(demo);
  const [open, setOpen] = useState<string | null>(null);

  // Prefer real release memory when this service has history.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/memory/similar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ features, tag: release.version }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: SimilarityResult | null) => {
        if (!cancelled && d?.similar) setResult(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [features, release.version]);

  const ins = result.insight;
  const elevated = ins.liftVsBaseline !== null && ins.liftVsBaseline >= 1.2;

  return (
    <Card>
      <CardHeader
        icon="history"
        title="Similar releases"
        description="Release memory: how releases like this one turned out"
        action={<Badge className={result.origin === "github" ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-50 text-slate-600 ring-slate-300"}>{result.origin === "github" ? "Your release memory" : "Demo release memory"}</Badge>}
      />

      <div className={cn("mx-5 mt-4 rounded-lg p-3.5 text-[13px] ring-1 ring-inset", elevated ? "bg-orange-50/70 text-orange-950 ring-orange-200" : "bg-slate-50 text-slate-700 ring-slate-200")}>
        <div className="flex items-start gap-2">
          <Icon name={elevated ? "alert" : "sparkles"} className={cn("mt-0.5 h-4 w-4 shrink-0", elevated ? "text-orange-600" : "text-iq-600")} />
          <div>
            <p className="leading-relaxed">{ins.statement}</p>
            {ins.lessons.length > 0 && (
              <div className="mt-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider opacity-70">Lessons from linked incidents</div>
                <ul className="mt-1 space-y-1">
                  {ins.lessons.map((l) => (
                    <li key={l} className="flex gap-1.5 text-[12px]"><span className="opacity-50">→</span><span>{l}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      {result.similar.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13px] text-slate-500">No sufficiently similar releases in memory yet. Memory grows with every assessed release.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
          {result.similar.map((s) => (
            <SimilarRow key={String(s.entry.releaseId)} s={s} open={open === String(s.entry.releaseId)} onToggle={() => setOpen((o) => (o === String(s.entry.releaseId) ? null : String(s.entry.releaseId)))} current={{ features, tag: release.version, riskScore, recommendation }} />
          ))}
        </ul>
      )}
      <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-400">
        Similarity blends change profile, risk profile, components, service, size, risk score and version bump. Outcomes are recorded or inferred (revert or hotfix release after deploy). Problem rates are smoothed for small samples.
      </p>
    </Card>
  );
}

function SimilarRow({ s, open, onToggle, current }: { s: SimilarRelease; open: boolean; onToggle: () => void; current: { features: ReleaseFeatures; tag: string; riskScore: number; recommendation: string } }) {
  const e = s.entry;
  const o = OUTCOME[e.outcome?.status ?? "unknown"];
  const pct = Math.round(s.similarity * 100);
  return (
    <li>
      <button onClick={onToggle} className={cn("grid w-full grid-cols-[1fr_auto] items-start gap-3 px-5 py-3 text-left hover:bg-slate-50", open && "bg-azure-50/40")}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Icon name={open ? "chevronDown" : "chevronRight"} className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-mono text-[13px] font-semibold text-slate-900">{e.service}</span>
            <span className="rounded bg-slate-100 px-1.5 py-px font-mono text-[11px] text-slate-600">{e.tag}</span>
            <span className="text-[11px] text-slate-400">{fmtDate(e.publishedAt)}</span>
            <Badge className={o.cls}>{o.label}</Badge>
            {e.incidents.map((i) => (
              <Badge key={i.externalRef} className="bg-white text-red-700 ring-red-200">{i.externalRef} · {i.severity}{i.customerImpactMinutes ? ` · ${i.customerImpactMinutes} min` : ""}</Badge>
            ))}
          </div>
          <div className="mt-1 pl-5 text-[12px] text-slate-500">
            At the time: risk {e.decision.riskScore} ({e.decision.riskLevel.toLowerCase()}), “{e.decision.recommendation}”
          </div>
          {s.sharedTraits.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1 pl-5">
              {s.sharedTraits.slice(0, 4).map((t) => (
                <span key={t} className="rounded-full bg-iq-50 px-2 py-0.5 text-[11px] text-iq-800 ring-1 ring-inset ring-iq-100">{t}</span>
              ))}
            </div>
          )}
        </div>
        <div className="w-24 text-right">
          <div className="text-[15px] font-semibold tabular-nums text-slate-900">{pct}%</div>
          <div className="text-[10px] text-slate-400">similar</div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-iq-500" style={{ width: `${pct}%` }} /></div>
        </div>
      </button>

      {open && (
        <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-3">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-slate-400">
                <th className="py-1.5 pr-3 font-medium" />
                <th className="py-1.5 pr-3 font-medium">This release · {current.tag}</th>
                <th className="py-1.5 font-medium">{e.service} · {e.tag}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 align-top">
              {[
                ["Risk at decision", `${current.riskScore}`, `${e.decision.riskScore} (${e.decision.riskLevel})`],
                ["Recommendation", current.recommendation, e.decision.recommendation],
                ["Size", `${current.features.commits} commits · ${current.features.pulls} PRs`, `${e.features.commits} commits · ${e.features.pulls} PRs`],
                ["Change types", catList(current.features), catList(e.features)],
                ["Components", current.features.components.join(", ") || "none", e.features.components.join(", ") || "none"],
                ["Outcome", "Not yet deployed", `${o.label}${e.outcome ? ` (${e.outcome.source}${e.outcome.source === "inferred" ? `, ${Math.round(e.outcome.confidence * 100)}%` : ""})` : ""}${e.outcome?.notes ? `: ${e.outcome.notes}` : ""}`],
                ["Incidents", "None", e.incidents.length ? e.incidents.map((i) => `${i.externalRef} ${i.title}`).join("; ") : "None"],
              ].map(([k, a, b]) => (
                <tr key={k}>
                  <td className="py-1.5 pr-3 text-slate-400">{k}</td>
                  <td className="py-1.5 pr-3 text-slate-800">{a}</td>
                  <td className="py-1.5 text-slate-800">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Why they match</div>
              <ul className="mt-1 space-y-0.5 text-[12px] text-slate-600">
                {s.components.filter((c) => c.score > 0).sort((a, b) => b.score * b.weight - a.score * a.weight).slice(0, 5).map((c) => (
                  <li key={c.label} className="flex justify-between gap-2"><span>{c.label}</span><span className="tabular-nums text-slate-400">{Math.round(c.score * 100)}% × {Math.round(c.weight * 100)}</span></li>
                ))}
              </ul>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Differences</div>
              <ul className="mt-1 space-y-0.5 text-[12px] text-slate-600">
                {s.differences.length ? s.differences.map((d) => <li key={d}>{d}</li>) : <li>No notable differences</li>}
              </ul>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
