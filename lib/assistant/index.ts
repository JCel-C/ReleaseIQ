import type { DatabaseSync } from "node:sqlite";
import { loadAssessmentDocument } from "../engine";
import { audit } from "../governance/audit";
import { governanceFor, syncApprovals } from "../governance/store";
import { similarForRelease } from "../memory/store";
import { liveInsights } from "../live/insights";
import { liveDetail } from "../live/views";
import { getSettings } from "../workspace";
import { AssistantError, type AssistantConfig } from "./claude";
import { aiProviderSummary, callModel, orgAssistantConfig } from "./keys";
import { buildContext, keepKnown, type AssistantContext, type EvidenceItem } from "./context";
import { ANSWER_SCHEMA, BRIEF_SCHEMA, cleanAnswer, cleanBrief, type Answer, type Brief } from "./schema";
import type { AiState, StoredAnswer, StoredBrief } from "./types";

/**
 * AI analysis: a brief for a release or pull request and answers to questions about it, grounded in
 * everything Release Steward knows about the change (lib/assistant/context.ts), written by the AI
 * provider the organisation chose, with its own key (lib/assistant/keys.ts).
 *
 * - Advisory only: it never changes a score, recommendation, policy result or approval.
 * - Off unless an admin saved the organisation's key and turned AI on.
 * - Every call is stored (ai_requests) and audited; a brief is reused until the assessment changes.
 * - Citations Claude makes that aren't in the record are dropped.
 */

export { AssistantError } from "./claude";
export { AiKeyError, aiProviderSummary, removeAiProvider, saveAiProvider } from "./keys";
export type { AiState, Answer, Brief, EvidenceItem, StoredAnswer, StoredBrief } from "./types";

export const MAX_QUESTION = 500;

export function aiState(db: DatabaseSync, userId: number, now = new Date()): AiState {
  const p = aiProviderSummary(db, userId);
  return { configured: !!p, enabled: getSettings(db, userId).aiEnabled, model: p?.model ?? null, usedToday: usedToday(db, userId, now), dailyLimit: p?.dailyLimit ?? 0, provider: p };
}

function usedToday(db: DatabaseSync, userId: number, now: Date): number {
  const since = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  return (db.prepare(`SELECT COUNT(*) AS n FROM ai_requests WHERE user_id = ? AND created_at >= ?`).get(userId, since) as { n: number }).n;
}

/** Everything about one subject (release or open PR) in this workspace, as the record the AI sees. */
export function subjectContext(db: DatabaseSync, userId: number, slug: string): { ctx: AssistantContext; inputHash: string; repositoryId: number; title: string } | null {
  const d = liveDetail(db, userId, slug, (repoId, releaseId) => loadAssessmentDocument(db, repoId, releaseId));
  if (!d) return null;
  syncApprovals(db, userId);
  const governance = governanceFor(db, userId, { type: d.kind, repositoryId: d.repositoryId, ref: d.kind === "pr" ? d.prNumber! : d.releaseId!, author: d.author, assessment: d.assessment });
  const similar = d.kind === "release" && d.releaseId ? similarForRelease(db, userId, d.releaseId, 4) : null;
  const insights = liveInsights(db, userId, d, governance, similar);
  const ctx = buildContext({ d, gate: governance.gate, approvals: governance.current, similar, insights });
  const title = d.kind === "pr" ? `${d.repository} #${d.prNumber}` : `${d.repository} ${d.assessment.tagName}`;
  return { ctx, inputHash: d.assessment.inputHash, repositoryId: d.repositoryId, title };
}

interface Row {
  id: number;
  input_hash: string;
  model: string;
  question: string | null;
  content: string;
  actor: string;
  created_at: string;
}

/** The latest brief and recent questions for a subject (no call to the AI provider). */
export function assistantFor(db: DatabaseSync, userId: number, slug: string, inputHash: string | null): { brief: StoredBrief | null; answers: StoredAnswer[] } {
  const b = db.prepare(`SELECT * FROM ai_requests WHERE user_id = ? AND subject = ? AND kind = 'brief' ORDER BY id DESC LIMIT 1`).get(userId, slug) as Row | undefined;
  const qs = db.prepare(`SELECT * FROM ai_requests WHERE user_id = ? AND subject = ? AND kind = 'question' ORDER BY id DESC LIMIT 10`).all(userId, slug) as unknown as Row[];
  const brief = b ? (() => {
    const c = JSON.parse(b.content) as { brief: Brief; evidence: EvidenceItem[] };
    return { brief: c.brief, evidence: c.evidence, model: b.model, createdAt: b.created_at, actor: b.actor, current: b.input_hash === inputHash };
  })() : null;
  return {
    brief,
    answers: qs.map((q) => {
      const c = JSON.parse(q.content) as Answer & { evidence: string[]; cited?: EvidenceItem[] };
      return { id: q.id, question: q.question ?? "", answer: c.answer, evidence: c.evidence, actor: q.actor, createdAt: q.created_at };
    }),
  };
}

interface Actor {
  userId: number;
  login: string;
}

function ready(db: DatabaseSync, userId: number, now: Date, cfg: AssistantConfig | null): AssistantConfig {
  if (!cfg) throw new AssistantError("Your organisation hasn't added its AI provider key yet. An admin can add it under Organisation → AI analysis.", 503);
  if (!getSettings(db, userId).aiEnabled) throw new AssistantError("AI analysis is turned off for this organisation. An admin can turn it on under Organisation.", 403);
  if (usedToday(db, userId, now) >= cfg.dailyLimit) throw new AssistantError(`Your organisation has used today's ${cfg.dailyLimit} AI requests. The limit resets at midnight UTC.`, 429);
  return cfg;
}

function store(db: DatabaseSync, a: Actor, kind: "brief" | "question", slug: string, inputHash: string, model: string, question: string | null, content: unknown, usage: { input: number; output: number; cacheRead: number }, now: Date): number {
  const r = db
    .prepare(`INSERT INTO ai_requests (user_id, kind, subject, input_hash, model, question, content, input_tokens, output_tokens, cache_read_tokens, actor, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(a.userId, kind, slug, inputHash, model, question, JSON.stringify(content), usage.input, usage.output, usage.cacheRead, a.login, now.toISOString());
  return Number(r.lastInsertRowid);
}

const BRIEF_TASK = `Write a release brief for the change in the record: a headline, a short summary, the main risks (most important first, at most five), concrete recommendations with when to do them (at most five), questions a reviewer should ask (at most four), and caveats about what the record doesn't show. Cite labels for every risk and recommendation.`;

/** A brief for a subject: the stored one while the assessment and model are unchanged, else a new one. */
export async function generateBrief(db: DatabaseSync, a: Actor, slug: string, o: { force?: boolean; now?: Date; cfg?: AssistantConfig | null } = {}): Promise<StoredBrief & { cached: boolean }> {
  const now = o.now ?? new Date();
  const cfg = o.cfg === undefined ? orgAssistantConfig(db, a.userId) : o.cfg;
  const s = subjectContext(db, a.userId, slug);
  if (!s) throw new AssistantError("That release or pull request wasn't found.", 404);
  const existing = assistantFor(db, a.userId, slug, s.inputHash).brief;
  if (!o.force && existing?.current && cfg && cachedModelOk(db, a.userId, slug, cfg.model)) return { ...existing, cached: true };
  ready(db, a.userId, now, cfg);
  const r = await callModel<unknown>(cfg!, { context: s.ctx.text, task: BRIEF_TASK, schema: BRIEF_SCHEMA, schemaName: "release_brief" });
  const brief = cleanBrief(r.data, (ids) => keepKnown(ids, s.ctx.evidence));
  const cited = new Set([...brief.risks, ...brief.recommendations].flatMap((x) => x.evidence));
  const evidence = s.ctx.evidence.filter((e) => cited.has(e.id));
  store(db, a, "brief", slug, s.inputHash, r.model, null, { brief, evidence, requestedModel: cfg!.model }, r.usage, now);
  audit(db, { userId: a.userId, actor: a.login, action: "ai.brief.generated", repositoryId: s.repositoryId, subject: slug, summary: `AI brief written for ${s.title}`, details: { model: r.model, inputHash: s.inputHash, inputTokens: r.usage.input, outputTokens: r.usage.output }, at: now.toISOString() });
  return { brief, evidence, model: r.model, createdAt: now.toISOString(), actor: a.login, current: true, cached: false };
}

/** The stored brief was asked of the model now configured (a fallback answer still counts). */
function cachedModelOk(db: DatabaseSync, userId: number, slug: string, model: string): boolean {
  const b = db.prepare(`SELECT content FROM ai_requests WHERE user_id = ? AND subject = ? AND kind = 'brief' ORDER BY id DESC LIMIT 1`).get(userId, slug) as { content: string } | undefined;
  return !!b && (JSON.parse(b.content) as { requestedModel?: string }).requestedModel === model;
}

/** Answer a question about one subject from its record. */
export async function askQuestion(db: DatabaseSync, a: Actor, slug: string, question: string, o: { now?: Date; cfg?: AssistantConfig | null } = {}): Promise<StoredAnswer & { cited: EvidenceItem[] }> {
  const now = o.now ?? new Date();
  const q = (question ?? "").replace(/\s+/g, " ").trim();
  if (!q) throw new AssistantError("Type a question first.", 400);
  if (q.length > MAX_QUESTION) throw new AssistantError(`Keep questions under ${MAX_QUESTION} characters.`, 400);
  const cfg = ready(db, a.userId, now, o.cfg === undefined ? orgAssistantConfig(db, a.userId) : o.cfg);
  const s = subjectContext(db, a.userId, slug);
  if (!s) throw new AssistantError("That release or pull request wasn't found.", 404);
  const task = `Answer this question about the change in the record, in at most 150 words, and cite the labels you used. If the record can't answer it, say so.\n<question>\n${q}\n</question>`;
  const r = await callModel<unknown>(cfg, { context: s.ctx.text, task, schema: ANSWER_SCHEMA, maxTokens: 8000, schemaName: "answer" });
  const ans = cleanAnswer(r.data, (ids) => keepKnown(ids, s.ctx.evidence));
  const id = store(db, a, "question", slug, s.inputHash, r.model, q, ans, r.usage, now);
  audit(db, { userId: a.userId, actor: a.login, action: "ai.question", repositoryId: s.repositoryId, subject: slug, summary: `Asked AI about ${s.title}`, details: { model: r.model, question: q.slice(0, 200) }, at: now.toISOString() });
  return { id, question: q, ...ans, actor: a.login, createdAt: now.toISOString(), cited: s.ctx.evidence.filter((e) => ans.evidence.includes(e.id)) };
}

/** Evidence labels for a subject as it is now (to show what an answer's citations point at). */
export function evidenceFor(db: DatabaseSync, userId: number, slug: string): EvidenceItem[] {
  return subjectContext(db, userId, slug)?.ctx.evidence ?? [];
}
