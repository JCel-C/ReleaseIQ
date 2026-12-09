import type { EvidenceItem } from "./context";
import type { Answer, Brief } from "./schema";

/** Shapes shared with the browser (AssistantPanel). */

export type { EvidenceItem } from "./context";
export type { Answer, Brief } from "./schema";

export interface AiState {
  /** ANTHROPIC_API_KEY is set on this server. */
  configured: boolean;
  /** The organisation turned AI on. */
  enabled: boolean;
  model: string | null;
  usedToday: number;
  dailyLimit: number;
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
