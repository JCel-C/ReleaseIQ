/**
 * Release Memory: types.
 * Every assessed release becomes a permanent memory: its decision-time assessment, a feature
 * fingerprint for similarity search, its outcome and any linked incidents.
 */

export const MEMORY_VERSION = "1.0.0";

export type OutcomeStatus = "success" | "degraded" | "hotfixed" | "rolled_back" | "incident" | "not_deployed";
export const BAD_OUTCOMES: OutcomeStatus[] = ["degraded", "hotfixed", "rolled_back", "incident"];
export type Severity = "SEV1" | "SEV2" | "SEV3" | "SEV4";
export type IncidentRelation = "caused" | "contributed" | "related";

/** Fingerprint used to compare releases. Pure data, derived from the assessment's signals. */
export interface ReleaseFeatures {
  service: string;
  categories: Record<string, number>; // change category → matching changes
  riskRules: string[]; // risk rule keys that fired (e.g. risk.change.migration, risk.timing.weekend)
  components: string[]; // conventional-commit scopes / blast components
  commits: number;
  pulls: number;
  authors: number;
  semverBump: string;
  riskScore: number;
  weekend: boolean;
}

export interface Outcome {
  status: OutcomeStatus;
  source: "manual" | "inferred";
  confidence: number; // 1 for manual
  evidence: string[];
  notes?: string | null;
  deployedAt?: string | null;
  recordedAt?: string;
}

export interface IncidentLink {
  id: number;
  externalRef: string; // e.g. INC-1043
  title: string;
  severity: Severity;
  relation: IncidentRelation;
  startedAt: string;
  customerImpactMinutes: number | null;
  summary: string | null;
}

export interface MemoryEntry {
  releaseId: number | string; // number for real releases, string for demo memory
  repositoryId?: number;
  service: string;
  tag: string;
  publishedAt: string;
  decision: { riskScore: number; riskLevel: string; confidence: number; recommendation: string; engineVersion: string; summary: string };
  features: ReleaseFeatures;
  outcome: Outcome | null;
  incidents: IncidentLink[];
}

export interface SimilarRelease {
  entry: MemoryEntry;
  similarity: number; // 0–1
  sharedTraits: string[];
  differences: string[];
  components: { label: string; score: number; weight: number }[]; // explanation of the score
}

export interface HistoricalInsight {
  similarWithOutcome: number;
  badAmongSimilar: number;
  similarBadRate: number | null; // Laplace-smoothed
  baselineRate: number | null; // across all memory with outcomes
  baselineCount: number;
  liftVsBaseline: number | null;
  statement: string;
  lessons: string[]; // from linked incidents of similar releases
}

export interface SimilarityResult {
  origin: "github" | "demo";
  target: { service: string; tag?: string };
  similar: SimilarRelease[];
  insight: HistoricalInsight;
}
