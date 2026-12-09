/** The shapes Claude answers in (structured outputs), and checks on what comes back. Pure. */

const evidence = { type: "array", items: { type: "string" }, description: "Evidence labels from the context, e.g. F1, W2, S1." } as const;

export const BRIEF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "summary", "risks", "recommendations", "reviewerQuestions", "caveats"],
  properties: {
    headline: { type: "string", description: "One sentence: what this change is and how risky it is." },
    summary: { type: "string", description: "Two to four sentences for a release manager." },
    risks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "explanation", "evidence"],
        properties: { title: { type: "string" }, explanation: { type: "string" }, evidence },
      },
    },
    recommendations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["action", "why", "when", "evidence"],
        properties: {
          action: { type: "string" },
          why: { type: "string" },
          when: { type: "string", enum: ["before merge", "before deploy", "after deploy"] },
          evidence,
        },
      },
    },
    reviewerQuestions: { type: "array", items: { type: "string" } },
    caveats: { type: "array", items: { type: "string" }, description: "What the data doesn't show or can't confirm." },
  },
} as const;

export const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "evidence"],
  properties: { answer: { type: "string" }, evidence },
} as const;

export type When = "before merge" | "before deploy" | "after deploy";

export interface Brief {
  headline: string;
  summary: string;
  risks: { title: string; explanation: string; evidence: string[] }[];
  recommendations: { action: string; why: string; when: When; evidence: string[] }[];
  reviewerQuestions: string[];
  caveats: string[];
}

export interface Answer {
  answer: string;
  evidence: string[];
}

const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const WHEN: When[] = ["before merge", "before deploy", "after deploy"];

/** Normalise Claude's brief and keep only citations that exist (`keep` filters evidence labels). */
export function cleanBrief(raw: unknown, keep: (ids: unknown) => string[]): Brief {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    headline: str(o.headline, 300),
    summary: str(o.summary, 1500),
    risks: arr(o.risks, 8)
      .map((r) => r as Record<string, unknown>)
      .map((r) => ({ title: str(r.title, 160), explanation: str(r.explanation, 800), evidence: keep(r.evidence) }))
      .filter((r) => r.title),
    recommendations: arr(o.recommendations, 8)
      .map((r) => r as Record<string, unknown>)
      .map((r) => ({ action: str(r.action, 300), why: str(r.why, 600), when: (WHEN.includes(r.when as When) ? r.when : "before deploy") as When, evidence: keep(r.evidence) }))
      .filter((r) => r.action),
    reviewerQuestions: arr(o.reviewerQuestions, 6).map((q) => str(q, 300)).filter(Boolean),
    caveats: arr(o.caveats, 6).map((q) => str(q, 300)).filter(Boolean),
  };
}

export function cleanAnswer(raw: unknown, keep: (ids: unknown) => string[]): Answer {
  const o = (raw ?? {}) as Record<string, unknown>;
  return { answer: str(o.answer, 4000), evidence: keep(o.evidence) };
}
