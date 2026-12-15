import type { EvidenceItem } from "./context";
import type { Answer, Brief } from "./schema";
import type { AiProviderSummary } from "./keys";

/** Shapes shared with the browser (AssistantPanel). */

export type { EvidenceItem } from "./context";
export type { Answer, Brief } from "./schema";
export type { AiProviderSummary } from "./keys";

export interface AiState {
  /** The organisation saved its own AI provider key. */
  configured: boolean;
  /** The organisation turned AI on. */
  enabled: boolean;
  model: string | null;
  usedToday: number;
  dailyLimit: number;
  /** The organisation's provider (never the key itself). */
  provider: AiProviderSummary | null;
}

export interface StoredBrief {
  brief: Brief;
  evidence: EvidenceItem[];
  model: string;
  createdAt: string;
  actor: string;
  /** False when the assessment changed after the brief was written. */
  current: boolean;
}

export interface StoredAnswer extends Answer {
  id: number;
  question: string;
  actor: string;
  createdAt: string;
}
