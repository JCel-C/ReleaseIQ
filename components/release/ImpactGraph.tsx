"use client";

import { useEffect, useMemo, useState } from "react";
import { analyzeImpact, type ReleaseProfile } from "@/lib/graph/impact";
import { demoGraph } from "@/lib/graph/demo";
import type { EdgeType, GraphNode, ImpactLevel, ReleaseImpact } from "@/lib/graph/types";
import { cn } from "@/lib/format";
import { Icon } from "../ui/Icon";
import { Badge, Card, CardHeader } from "../ui/primitives";

const LEVEL: Record<ImpactLevel, { fill: string; stroke: string; text: string; badge: string }> = {
  High: { fill: "#fef2f2", stroke: "#dc2626", text: "#991b1b", badge: "bg-red-50 text-red-700 ring-red-600/20" },
  Medium: { fill: "#fff7ed", stroke: "#ea580c", text: "#9a3412", badge: "bg-orange-50 text-orange-700 ring-orange-600/20" },
  Low: { fill: "#fefce8", stroke: "#ca8a04", text: "#854d0e", badge: "bg-yellow-50 text-yellow-800 ring-yellow-600/20" },
};
const TYPE_LABEL: Record<EdgeType, string> = { api: "API", runtime: "Runtime", library: "Library", event: "Events", data: "Data" };
const SOURCE_LABEL = { catalog: "Declared", manifest: "Manifest", "pr-mention": "Inferred (PRs)", demo: "Demo" } as const;

const W = 1000;
const NODE_W = 176;
const NODE_H = 42;
const ROW = 58;
const COLS = { up: 100, center: 380, d1: 640, d2: 880 };
const trunc = (s: string, n = 19) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function ImpactGraph({ service, tag, profile }: { service: string; tag: string; profile: ReleaseProfile }) {
  const demo = useMemo(() => analyzeImpact(demoGraph, service, { ...profile, tag }), [service, tag, profile]);
  const [impact, setImpact] = useState<ReleaseImpact>(demo);
  const [selected, setSelected] = useState<string | null>(null);

  // Prefer the real graph from imported GitHub data when this service is a connected repository.
  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ service, tag, ...(profile.riskLevel ? { riskLevel: profile.riskLevel } : {}), ...(profile.breaking ? { breaking: "1" } : {}), ...(profile.apiChange ? { api: "1" } : {}), ...(profile.dataChange ? { data: "1" } : {}) });
    fetch(`/api/dependency-graph?${q}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { impact?: ReleaseImpact } | null) => {
        if (!cancelled && d?.impact) setImpact(d.impact);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [service, tag, profile]);

  useEffect(() => setSelected(null), [impact]);

  const layout = useMemo(() => {
    const byId = new Map(impact.view.nodes.map((n) => [n.id, n]));
    const up = impact.upstream.filter((u) => u.depth === 1).map((u) => u.id);
    const d1 = impact.impacted.filter((i) => i.depth === 1).map((i) => i.id);
    const d2 = impact.impacted.filter((i) => i.depth > 1).map((i) => i.id);
    const rows = Math.max(up.length, d1.length, d2.length, 1);
    const H = Math.max(220, rows * ROW + 60);
    const place = (ids: string[], x: number) => ids.map((id, i) => ({ id, x, y: H / 2 + (i - (ids.length - 1) / 2) * ROW }));
    const pos = new Map<string, { x: number; y: number }>();
    for (const p of [...place(up, COLS.up), ...place([impact.service], COLS.center), ...place(d1, COLS.d1), ...place(d2, COLS.d2)]) pos.set(p.id, p);
    return { byId, pos, H, up, d1, d2 };
  }, [impact]);

  const impactedById = new Map(impact.impacted.map((i) => [i.id, i]));
  const sel = selected ? impactedById.get(selected) : undefined;
  const onPath = (id: string) => !sel || sel.path.includes(id);
  const edgeOnPath = (a: string, b: string) => !sel || sel.path.some((p, i) => i > 0 && sel.path[i - 1] === a && p === b);

  // Edges drawn left → right in the direction failure travels: upstream → service → dependents.
  const lines = impact.view.edges.flatMap((e) => {
    const isUp = e.from === impact.service;
    const a = layout.pos.get(e.to); // the dependency (left)
    const b = layout.pos.get(e.from); // the dependent (right)
    if (!a || !b || a.x >= b.x) return [];
    const imp = impactedById.get(e.from);
    const color = isUp ? "#94a3b8" : imp ? LEVEL[imp.level].stroke : "#94a3b8";
    const active = isUp ? !sel : edgeOnPath(e.to, e.from);
    const x1 = a.x + NODE_W / 2;
    const x2 = b.x - NODE_W / 2 - 6;
    const mx = (x1 + x2) / 2;
    return [{ key: `${e.from}-${e.to}`, d: `M${x1},${a.y} C${mx},${a.y} ${mx},${b.y} ${x2},${b.y}`, color, dashed: e.source === "pr-mention", width: isUp ? 1.5 : 1.5 + (imp?.likelihood ?? 0) * 2.5, opacity: active ? 0.9 : 0.15, label: TYPE_LABEL[e.type], lx: mx, ly: (a.y + b.y) / 2 }];
  });

  const nodeBox = (n: GraphNode, x: number, y: number) => {
    const isRoot = n.id === impact.service;
    const imp = impactedById.get(n.id);
    const up = impact.upstream.find((u) => u.id === n.id);
    const fill = isRoot ? "#0b1f3a" : imp ? LEVEL[imp.level].fill : "#ffffff";
    const stroke = isRoot ? "#00b7a8" : imp ? LEVEL[imp.level].stroke : "#cbd5e1";
    const textColor = isRoot ? "#ffffff" : imp ? LEVEL[imp.level].text : "#334155";
    const dim = sel && !onPath(n.id) && !isRoot;
    return (
      <g key={n.id} transform={`translate(${x - NODE_W / 2},${y - NODE_H / 2})`} opacity={dim ? 0.3 : 1} style={{ cursor: imp ? "pointer" : "default" }} onClick={() => imp && setSelected(n.id)}>
        <rect width={NODE_W} height={NODE_H} rx={10} fill={fill} stroke={stroke} strokeWidth={isRoot || selected === n.id ? 2.5 : 1.25} strokeDasharray={n.kind === "external" ? "4 3" : undefined} />
        <text x={12} y={imp || up || isRoot ? 17 : 26} className="font-mono" fontSize={12} fontWeight={600} fill={textColor}>{trunc(n.label)}</text>
        {isRoot && <text x={12} y={33} fontSize={10.5} fill="#5fd9ce">this release{tag ? ` · ${tag}` : ""}</text>}
        {imp && <text x={12} y={33} fontSize={10.5} fill={textColor}>{imp.level} · {Math.round(imp.likelihood * 100)}% · {imp.depth === 1 ? "direct" : "indirect"}</text>}
        {up && <text x={12} y={33} fontSize={10.5} fill="#64748b">{n.kind === "external" ? "external · " : ""}{TYPE_LABEL[up.type]}</text>}
      </g>
    );
  };

  return (
    <Card>
      <CardHeader
        icon="layers"
        title="What breaks if this release fails"
        description="Dependency graph: upstream dependencies → this release → services that depend on it"
        action={
          <Badge className={impact.origin === "github" ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-50 text-slate-600 ring-slate-300"}>
            {impact.origin === "github" ? "From GitHub: catalog, manifests, PRs" : "Demo service catalog"}
          </Badge>
        }
      />
      <div className="px-5 pt-4">
        <p className="text-[13px] leading-relaxed text-slate-700">{impact.summary}</p>
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
          {(["High", "Medium", "Low"] as const).map((l) => (
            <span key={l} className={cn("rounded-md px-1.5 py-0.5 font-medium ring-1 ring-inset", LEVEL[l].badge)}>{impact.counts[l.toLowerCase() as "high"]} {l.toLowerCase()}</span>
          ))}
          <span className="rounded-md bg-slate-50 px-1.5 py-0.5 text-slate-600 ring-1 ring-inset ring-slate-200">{impact.counts.direct} direct · {impact.counts.indirect} indirect</span>
          <span className="rounded-md bg-slate-50 px-1.5 py-0.5 text-slate-600 ring-1 ring-inset ring-slate-200" title={impact.releaseFactorReason}>Propagation {Math.round(impact.releaseFactor * 100)}%</span>
        </div>
      </div>

      <div className="overflow-x-auto px-3 pt-2">
        <svg viewBox={`0 0 ${W} ${layout.H}`} className="w-full min-w-[720px]" role="img" aria-label={impact.summary}>
          <defs>
            {(["#94a3b8", ...Object.values(LEVEL).map((l) => l.stroke)] as string[]).map((c) => (
              <marker key={c} id={`arr-${c.slice(1)}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill={c} />
              </marker>
            ))}
          </defs>
          {[["up", COLS.up, "Depends on"], ["center", COLS.center, "Released service"], ["d1", COLS.d1, "Breaks directly"], ["d2", COLS.d2, "Breaks indirectly"]].map(([k, x, label]) =>
            k === "d2" && layout.d2.length === 0 ? null : k === "up" && layout.up.length === 0 ? null : (
              <text key={k as string} x={x as number} y={18} textAnchor="middle" fontSize={11} fontWeight={600} fill="#94a3b8" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>{label as string}</text>
            ),
          )}
          {lines.map((l) => (
            <g key={l.key} opacity={l.opacity}>
              <path d={l.d} fill="none" stroke={l.color} strokeWidth={l.width} strokeDasharray={l.dashed ? "5 4" : undefined} markerEnd={`url(#arr-${l.color.slice(1)})`} />
            </g>
          ))}
          {[...layout.pos.entries()].map(([id, p]) => {
            const n = layout.byId.get(id);
            return n ? nodeBox(n, p.x, p.y) : null;
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 pb-3 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="#64748b" strokeWidth="2" /></svg>Declared or manifest</span>
        <span className="flex items-center gap-1.5"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="#64748b" strokeWidth="2" strokeDasharray="5 4" /></svg>Inferred from PRs</span>
        <span className="flex items-center gap-1.5"><svg width="16" height="12"><rect x="1" y="1" width="14" height="10" rx="3" fill="#fff" stroke="#94a3b8" strokeDasharray="3 2" /></svg>External service</span>
        <span>Thicker line = higher likelihood · click a service to trace its path</span>
        {sel && <button onClick={() => setSelected(null)} className="font-medium text-azure-700 hover:underline">Show all</button>}
      </div>

      {sel && (
        <div className="mx-5 mb-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold text-slate-900">{sel.label}</span>
            <Badge className={LEVEL[sel.level].badge}>{sel.level} · {Math.round(sel.likelihood * 100)}%</Badge>
            {sel.audience && <span className="text-slate-500">Affects: {sel.audience}</span>}
          </div>
          <p className="mt-1 text-slate-600">{sel.explanation}</p>
          {sel.evidence.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-slate-500">
              {sel.evidence.slice(0, 4).map((e, i) => (
                <li key={i} className="flex gap-1.5"><Icon name="file" className="mt-0.5 h-3 w-3 shrink-0" /><span><span className="font-mono">{e.ref}</span>: {e.detail}</span></li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 border-t border-slate-100 md:grid-cols-[3fr_2fr] md:divide-x md:divide-slate-100">
        <div className="px-5 py-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Downstream: breaks if this release fails</div>
          {impact.impacted.length === 0 ? (
            <p className="py-3 text-[12px] text-slate-500">No known dependents. Failure should stay contained.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {impact.impacted.map((i) => (
                <li key={i.id}>
                  <button onClick={() => setSelected(i.id)} className={cn("grid w-full grid-cols-[64px_1fr_auto] items-center gap-2 py-2 text-left text-[12px]", selected === i.id && "bg-azure-50/50")}>
                    <Badge className={cn("justify-center", LEVEL[i.level].badge)}>{i.level}</Badge>
                    <span className="min-w-0">
                      <span className="font-mono text-slate-800">{i.label}</span>
                      <span className="ml-1.5 text-slate-400">{i.depth === 1 ? "direct" : `via ${i.path.slice(1, -1).join(" → ")}`} · {TYPE_LABEL[i.via]}</span>
                      {i.audience && <span className="block truncate text-[11px] text-slate-500">{i.audience}</span>}
                    </span>
                    <span className="tabular-nums font-medium text-slate-700">{Math.round(i.likelihood * 100)}%</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="px-5 py-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Upstream: this release depends on</div>
          <ul className="divide-y divide-slate-100">
            {impact.upstream.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-2 py-2 text-[12px]">
                <span className="min-w-0">
                  <span className="font-mono text-slate-800">{u.label}</span>
                  <span className="ml-1.5 text-slate-400">{u.depth > 1 ? "transitive · " : ""}{u.kind === "external" ? "external · " : ""}{TYPE_LABEL[u.type]}</span>
                </span>
                <span className="shrink-0 text-[11px] text-slate-500" title={u.evidence[0] ? `${u.evidence[0].ref}: ${u.evidence[0].detail}` : undefined}>{SOURCE_LABEL[u.source]} · {Math.round(u.confidence * 100)}%</span>
              </li>
            ))}
            {impact.upstream.length === 0 && <li className="py-3 text-[12px] text-slate-500">No dependencies found.</li>}
          </ul>
        </div>
      </div>
    </Card>
  );
}
