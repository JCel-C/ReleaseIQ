/**
 * Dependency graph: types.
 *
 * Edge direction: `from` DEPENDS ON `to` (from calls / imports / consumes to).
 *   upstream(X)   = what X depends on (X → …): if those fail, X degrades
 *   downstream(X) = what depends on X (… → X): these break if X's release fails
 */

export const GRAPH_VERSION = "1.0.0";

export type NodeKind = "service" | "library" | "external";
export type EdgeType = "api" | "runtime" | "library" | "event" | "data";
export type EdgeSource = "catalog" | "manifest" | "pr-mention" | "demo";
export type ImpactLevel = "High" | "Medium" | "Low";

export interface GraphNode {
  id: string; // normalised service name, e.g. "payments-api"
  label: string;
  kind: NodeKind;
  connected: boolean; // a repository connected in Release Steward
  repositoryId?: number;
  criticality?: "high" | "medium" | "low";
  audience?: string; // who is affected if it's down, from a declaration
}

export interface EdgeEvidence {
  source: EdgeSource;
  ref: string; // file path, "PR #123", …
  detail: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  type: EdgeType;
  source: EdgeSource; // strongest source
  confidence: number; // 0–1
  evidence: EdgeEvidence[];
}

export interface DependencyGraph {
  version: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  origin: "github" | "demo";
}

export interface ImpactedService {
  id: string;
  label: string;
  kind: NodeKind;
  connected: boolean;
  depth: number; // 1 = depends directly on the released service
  likelihood: number; // 0–1, chance it is affected if the release fails
  level: ImpactLevel;
  path: string[]; // released service … → this service (impact direction)
  via: EdgeType; // type of the edge into this service on the strongest path
  audience?: string;
  criticality?: GraphNode["criticality"];
  explanation: string;
  evidence: EdgeEvidence[];
}

export interface UpstreamDependency {
  id: string;
  label: string;
  kind: NodeKind;
  connected: boolean;
  depth: number;
  type: EdgeType;
  source: EdgeSource;
  confidence: number;
  evidence: EdgeEvidence[];
}

export interface ReleaseImpact {
  service: string;
  origin: DependencyGraph["origin"];
  releaseFactor: number;
  releaseFactorReason: string;
  impacted: ImpactedService[]; // downstream, ranked
  upstream: UpstreamDependency[];
  summary: string;
  counts: { direct: number; indirect: number; high: number; medium: number; low: number };
  /** Sub-graph to draw: released service + upstream (depth 1) + downstream (≤ maxDepth). */
  view: { nodes: GraphNode[]; edges: GraphEdge[] };
}
