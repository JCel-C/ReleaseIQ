import { KNOWN_EXTERNALS, normalizeName, parseManifests, type ParsedManifests } from "./manifests";
import { GRAPH_VERSION, type DependencyGraph, type EdgeEvidence, type EdgeSource, type EdgeType, type GraphEdge, type GraphNode } from "./types";

/** One connected repository with its fetched manifest files. */
export interface RepoSource {
  repositoryId: number;
  name: string; // GitHub repo name
  fullName: string;
  files: Partial<Record<string, string>>;
}

export interface PullText {
  repositoryId: number;
  number: number;
  title: string;
  body: string | null;
}

const SOURCE_RANK: Record<EdgeSource, number> = { catalog: 3, manifest: 2, "pr-mention": 1, demo: 3 };
const CONF = { catalog: 0.95, manifestInternal: 0.9, manifestScoped: 0.75, external: 0.85, mentionBase: 0.35, mentionStep: 0.1, mentionCap: 0.7 };
const MAX_EVIDENCE = 10;

/** Merge duplicate (from → to) edges: strongest source wins, independent sources reinforce confidence. */
export function mergeEdges(edges: GraphEdge[]): GraphEdge[] {
  const by = new Map<string, GraphEdge>();
  for (const e of edges) {
    if (e.from === e.to) continue;
    const k = `${e.from}→${e.to}`;
    const cur = by.get(k);
    if (!cur) {
      by.set(k, { ...e, evidence: e.evidence.slice(0, MAX_EVIDENCE) });
      continue;
    }
    const stronger = SOURCE_RANK[e.source] > SOURCE_RANK[cur.source] || (SOURCE_RANK[e.source] === SOURCE_RANK[cur.source] && e.confidence > cur.confidence);
    const differentSource = e.source !== cur.source;
    const confidence = differentSource ? 1 - (1 - cur.confidence) * (1 - e.confidence) : Math.max(cur.confidence, e.confidence);
    by.set(k, {
      from: cur.from,
      to: cur.to,
      type: stronger ? e.type : cur.type,
      source: stronger ? e.source : cur.source,
      confidence: Math.min(0.99, round2(confidence)),
      evidence: [...cur.evidence, ...e.evidence].slice(0, MAX_EVIDENCE),
    });
  }
  return [...by.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

/**
 * Build the dependency graph for a user's connected repositories.
 * Deterministic: same repositories, files and PRs give the same graph.
 */
export function buildGraph(repos: RepoSource[], pulls: PullText[] = []): DependencyGraph {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const parsed = new Map<number, ParsedManifests>();
  const nodeIdByRepo = new Map<number, string>();
  const alias = new Map<string, string>(); // any known name → node id

  const ensure = (id: string, init: Omit<GraphNode, "id">) => {
    const cur = nodes.get(id);
    if (!cur) nodes.set(id, { id, ...init });
    else if (init.connected && !cur.connected) nodes.set(id, { ...cur, ...init, id });
    return id;
  };
  const edge = (from: string, to: string, type: EdgeType, source: EdgeSource, confidence: number, evidence: EdgeEvidence) => edges.push({ from, to, type, source, confidence, evidence: [evidence] });

  // 1. Nodes for connected repositories, plus every name they're known by.
  for (const r of [...repos].sort((a, b) => a.repositoryId - b.repositoryId)) {
    const m = parseManifests(r.files);
    parsed.set(r.repositoryId, m);
    const id = m.serviceName ?? normalizeName(r.name);
    nodeIdByRepo.set(r.repositoryId, id);
    ensure(id, { label: id, kind: "service", connected: true, repositoryId: r.repositoryId, criticality: m.criticality, audience: m.audience });
    for (const n of [r.name, r.fullName, id, ...m.publishes]) alias.set(n.toLowerCase(), id);
  }

  const resolve = (name: string) => alias.get(name.toLowerCase()) ?? alias.get(normalizeName(name));
  const apiProviders = new Map<string, string>();
  for (const [repoId, m] of parsed) for (const api of m.providesApis) apiProviders.set(api, nodeIdByRepo.get(repoId)!);

  for (const [repoId, m] of parsed) {
    const from = nodeIdByRepo.get(repoId)!;

    // 2. Declared dependencies (catalog-info.yaml / .releasesteward.yml): strongest signal.
    for (const d of m.declared) {
      const external = d.external || KNOWN_EXTERNALS.some((x) => x.id === d.name);
      const to = resolve(d.name) ?? ensure(d.name, { label: KNOWN_EXTERNALS.find((x) => x.id === d.name)?.label ?? d.name, kind: external ? "external" : "service", connected: false });
      edge(from, to, d.type, "catalog", CONF.catalog, { source: "catalog", ref: d.file, detail: `declares dependsOn ${d.name}` });
    }
    for (const api of m.consumesApis) {
      const to = apiProviders.get(api) ?? ensure(api, { label: api, kind: "service", connected: false });
      edge(from, to, "api", "catalog", CONF.catalog, { source: "catalog", ref: "catalog-info.yaml", detail: `consumesApis ${api}` });
    }

    // 3. Package manifests: internal packages published by other repos, and known external services.
    for (const p of m.packages) {
      const internal = resolve(p.name);
      if (internal && internal !== from) {
        edge(from, internal, "library", "manifest", CONF.manifestInternal, { source: "manifest", ref: p.file, detail: `depends on package ${p.name}` });
        continue;
      }
      const scoped = scopedMatch(p.name, alias);
      if (scoped && scoped !== from) {
        edge(from, scoped, "api", "manifest", CONF.manifestScoped, { source: "manifest", ref: p.file, detail: `uses client package ${p.name}` });
        continue;
      }
      const ext = KNOWN_EXTERNALS.find((x) => x.pattern.test(p.name));
      if (ext) {
        ensure(ext.id, { label: ext.label, kind: "external", connected: false });
        edge(from, ext.id, ext.type, "manifest", CONF.external, { source: "manifest", ref: p.file, detail: `uses ${p.name}` });
      }
    }
  }

  // 4. PR mentions of other connected services: weak, inferred signal.
  const connected = [...nodes.values()].filter((n) => n.connected && (n.id.length >= 5 || n.id.includes("-")));
  const mentionCounts = new Map<string, { n: number; api: boolean; ev: EdgeEvidence[] }>();
  for (const pr of [...pulls].sort((a, b) => a.repositoryId - b.repositoryId || a.number - b.number)) {
    const from = nodeIdByRepo.get(pr.repositoryId);
    if (!from) continue;
    const text = `${pr.title}\n${(pr.body ?? "").slice(0, 4000)}`;
    for (const target of connected) {
      if (target.id === from) continue;
      const re = new RegExp(`(^|[^\\w-])(${escape(target.id)}|${escape(target.id.replace(/-/g, " "))})([^\\w-]|$)`, "i");
      if (!re.test(text)) continue;
      const k = `${from}→${target.id}`;
      const cur = mentionCounts.get(k) ?? { n: 0, api: false, ev: [] };
      cur.n++;
      cur.api ||= /\b(api|client|sdk|endpoints?|webhooks?|contract|integration)\b/i.test(text);
      if (cur.ev.length < 5) cur.ev.push({ source: "pr-mention", ref: `PR #${pr.number}`, detail: pr.title.slice(0, 120) });
      mentionCounts.set(k, cur);
    }
  }
  for (const [k, v] of mentionCounts) {
    const [from, to] = k.split("→");
    edges.push({ from, to, type: v.api ? "api" : "runtime", source: "pr-mention", confidence: round2(Math.min(CONF.mentionCap, CONF.mentionBase + CONF.mentionStep * (v.n - 1))), evidence: v.ev });
  }

  return {
    version: GRAPH_VERSION,
    origin: "github",
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges: mergeEdges(edges),
  };
}

/** "@contoso/ledger-client" → "ledger-core"/"ledger" when such a connected service exists. */
function scopedMatch(pkg: string, alias: Map<string, string>): string | undefined {
  const base = pkg.replace(/^@[\w.-]+\//, "").replace(/[-_](client|sdk|api|types|proto|grpc)$/, "");
  if (base === pkg && !/[-_](client|sdk)$/.test(pkg)) return undefined; // only scoped or *-client/*-sdk packages
  for (const cand of [base, `${base}-core`, `${base}-api`, `${base}-service`, `${base}-svc`]) {
    const hit = alias.get(cand.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const round2 = (n: number) => Math.round(n * 100) / 100;
