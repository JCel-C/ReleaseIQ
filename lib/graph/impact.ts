import type { DependencyGraph, EdgeType, GraphEdge, ImpactedService, ImpactLevel, ReleaseImpact, UpstreamDependency } from "./types";

/** How strongly a failure of this release propagates, from the release's own assessment. */
export interface ReleaseProfile {
  riskLevel?: "Low" | "Medium" | "High" | "Critical";
  breaking?: boolean;
  apiChange?: boolean;
  dataChange?: boolean;
  tag?: string;
}

export function releaseFactor(p: ReleaseProfile): { factor: number; reason: string } {
  if (p.breaking) return { factor: 1, reason: "Contains breaking changes. Every consumer of the changed interface is exposed." };
  if (p.riskLevel === "Critical") return { factor: 1, reason: "Critical release risk." };
  if (p.apiChange) return { factor: 0.9, reason: "Changes API or integration contracts that consumers call." };
  if (p.riskLevel === "High") return { factor: 0.9, reason: "High release risk." };
  if (p.dataChange) return { factor: 0.85, reason: "Changes schemas or data that other services read." };
  if (p.riskLevel === "Medium") return { factor: 0.75, reason: "Medium release risk." };
  if (p.riskLevel === "Low") return { factor: 0.6, reason: "Low release risk." };
  return { factor: 0.75, reason: "No assessment available, so a neutral propagation factor is used." };
}

const HOP_DECAY = 0.8; // each extra hop dampens propagation (retries, caches, graceful degradation)
export const levelFor = (l: number): ImpactLevel => (l >= 0.55 ? "High" : l >= 0.3 ? "Medium" : "Low");
const TYPE_LABEL: Record<EdgeType, string> = { api: "API calls", runtime: "a runtime dependency", library: "a shared library", event: "events", data: "shared data" };
const CRIT: Record<string, number> = { high: 0, medium: 1, low: 2, none: 3 };
const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * What breaks if `service` fails? Strongest-path propagation over dependents (… → service),
 * up to maxDepth hops. likelihood(child) = likelihood(parent) × edge confidence × decay^(depth-1),
 * with likelihood(root) = the release factor. Cycles are safe: a node keeps its best path.
 */
export function analyzeImpact(graph: DependencyGraph, service: string, profile: ReleaseProfile = {}, maxDepth = 3): ReleaseImpact {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const root = nodeById.get(service);
  const { factor, reason } = releaseFactor(profile);
  const dependents = new Map<string, GraphEdge[]>();
  const deps = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    (dependents.get(e.to) ?? dependents.set(e.to, []).get(e.to)!).push(e);
    (deps.get(e.from) ?? deps.set(e.from, []).get(e.from)!).push(e);
  }

  // Downstream: best-first expansion by likelihood (deterministic tie-break by id).
  const best = new Map<string, { likelihood: number; depth: number; path: string[]; edge: GraphEdge; evidence: GraphEdge["evidence"] }>();
  const frontier: { id: string; likelihood: number; depth: number; path: string[] }[] = [{ id: service, likelihood: factor, depth: 0, path: [service] }];
  while (frontier.length) {
    frontier.sort((a, b) => b.likelihood - a.likelihood || a.id.localeCompare(b.id));
    const cur = frontier.shift()!;
    if (cur.depth >= maxDepth) continue;
    for (const e of (dependents.get(cur.id) ?? []).slice().sort((a, b) => a.from.localeCompare(b.from))) {
      if (e.from === service || cur.path.includes(e.from)) continue;
      const depth = cur.depth + 1;
      const likelihood = cur.likelihood * e.confidence * (depth > 1 ? HOP_DECAY : 1);
      const prev = best.get(e.from);
      if (prev && prev.likelihood >= likelihood) continue;
      const path = [...cur.path, e.from];
      best.set(e.from, { likelihood, depth, path, edge: e, evidence: e.evidence });
      frontier.push({ id: e.from, likelihood, depth, path });
    }
  }

  const impacted: ImpactedService[] = [...best.entries()]
    .map(([id, b]) => {
      const n = nodeById.get(id)!;
      const parent = b.path[b.path.length - 2];
      const how = `${n.label} depends on ${nodeById.get(parent)?.label ?? parent} through ${TYPE_LABEL[b.edge.type]} (${b.edge.source === "pr-mention" ? "inferred from PRs" : b.edge.source}, ${pct(b.edge.confidence)} confidence)`;
      return {
        id,
        label: n.label,
        kind: n.kind,
        connected: n.connected,
        depth: b.depth,
        likelihood: Math.round(b.likelihood * 100) / 100,
        level: levelFor(b.likelihood),
        path: b.path,
        via: b.edge.type,
        audience: n.audience,
        criticality: n.criticality,
        explanation: b.depth === 1 ? `${how}.` : `Indirect: ${b.path.map((p) => nodeById.get(p)?.label ?? p).join(" → ")}. ${how}.`,
        evidence: b.evidence,
      };
    })
    .sort((a, b) => b.likelihood - a.likelihood || CRIT[a.criticality ?? "none"] - CRIT[b.criticality ?? "none"] || a.depth - b.depth || a.id.localeCompare(b.id));

  // Upstream: what this service depends on (2 levels).
  const upstream: UpstreamDependency[] = [];
  const seenUp = new Set<string>([service]);
  let level = [service];
  for (let depth = 1; depth <= 2 && level.length; depth++) {
    const next: string[] = [];
    for (const id of level)
      for (const e of (deps.get(id) ?? []).slice().sort((a, b) => b.confidence - a.confidence || a.to.localeCompare(b.to))) {
        if (seenUp.has(e.to)) continue;
        seenUp.add(e.to);
        next.push(e.to);
        const n = nodeById.get(e.to)!;
        upstream.push({ id: e.to, label: n.label, kind: n.kind, connected: n.connected, depth, type: e.type, source: e.source, confidence: e.confidence, evidence: e.evidence });
      }
    level = next;
  }

  const counts = {
    direct: impacted.filter((i) => i.depth === 1).length,
    indirect: impacted.filter((i) => i.depth > 1).length,
    high: impacted.filter((i) => i.level === "High").length,
    medium: impacted.filter((i) => i.level === "Medium").length,
    low: impacted.filter((i) => i.level === "Low").length,
  };
  const label = root?.label ?? service;
  const top = impacted[0];
  const summary = impacted.length
    ? `If ${label}${profile.tag ? ` ${profile.tag}` : ""} fails, ${impacted.length} service${impacted.length === 1 ? " is" : "s are"} at risk: ${counts.direct} directly and ${counts.indirect} indirectly, ${counts.high} with high likelihood. Most exposed: ${top.label}${top.audience ? ` (${top.audience})` : ""}.`
    : `No services are known to depend on ${label}. Its failure should stay contained${root ? "" : ", but it isn't in the dependency graph yet"}.`;

  // View: upstream (1 hop) → released service → everything that breaks. Cross-links are left out for legibility.
  const up1 = new Set(upstream.filter((u) => u.depth === 1).map((u) => u.id));
  const down = new Set(impacted.map((i) => i.id));
  const view = {
    nodes: graph.nodes.filter((n) => n.id === service || up1.has(n.id) || down.has(n.id)),
    edges: graph.edges.filter((e) => (e.from === service && up1.has(e.to)) || (down.has(e.from) && (e.to === service || down.has(e.to)))),
  };

  return { service, origin: graph.origin, releaseFactor: factor, releaseFactorReason: reason, impacted, upstream, summary, counts, view };
}
