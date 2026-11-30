import type { DatabaseSync } from "node:sqlite";
import type { UserRow } from "../db/queries";
import { audit } from "../governance/audit";
import { hasLiveData } from "../live/views";
import { runAssistant, type AssistantEvent, type ChatTurn, type TurnFn } from "./agent";
import { assistantConfig, friendlyError } from "./client";
import { demoData, liveData } from "./data";

/** POST /api/assistant body. */
export interface AskBody {
  question?: unknown;
  history?: unknown;
  page?: unknown;
}

export const MAX_QUESTION_CHARS = 2000;
const MAX_HISTORY_CHARS = 8000;

// Per-user sliding window (in-process; the app runs as a single container).
const asked = new Map<number, number[]>();
export function takeQuota(userId: number, perHour: number, now = Date.now()): boolean {
  const recent = (asked.get(userId) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= perHour) {
    asked.set(userId, recent);
    return false;
  }
  recent.push(now);
  asked.set(userId, recent);
  return true;
}
export const resetQuota = () => asked.clear();

function parseHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is { role: string; content: string } => Boolean(t) && typeof t === "object" && typeof (t as ChatTurn).content === "string" && ((t as ChatTurn).role === "user" || (t as ChatTurn).role === "assistant"))
    .map((t) => ({ role: t.role as ChatTurn["role"], content: t.content.slice(0, MAX_HISTORY_CHARS) }));
}

const sse = (e: AssistantEvent) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const jsonError = (message: string, status: number) => Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Answer one question as a Server-Sent Events stream: `status` (what the agent is looking up),
 * `text` (answer deltas, markdown), then `done` or `error`. The question is audit-logged.
 */
export async function handleAsk(o: { db: DatabaseSync; user: UserRow; body: AskBody; turn: TurnFn; now?: Date; signal?: AbortSignal }): Promise<Response> {
  const cfg = assistantConfig();
  if (!cfg.configured) return jsonError("Ask ReleaseIQ isn't set up on this server yet. An admin needs to add ANTHROPIC_API_KEY to .env.local and restart.", 503);

  const question = typeof o.body.question === "string" ? o.body.question.trim() : "";
  if (!question) return jsonError("Type a question first.", 400);
  if (question.length > MAX_QUESTION_CHARS) return jsonError(`Keep questions under ${MAX_QUESTION_CHARS} characters.`, 400);
  if (!takeQuota(o.user.id, cfg.maxQuestionsPerHour)) return jsonError("You've reached the hourly limit for Ask ReleaseIQ. Try again later.", 429);

  const page = typeof o.body.page === "string" && /^\/[\w\-/?=&.%]*$/.test(o.body.page) ? o.body.page.slice(0, 200) : undefined;
  const now = o.now ?? new Date();
  const data = hasLiveData(o.db, o.user.id) ? liveData(o.db, o.user.id, now) : demoData();
  const actor = o.user.login;
  const enc = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AssistantEvent) => {
        try {
          controller.enqueue(enc.encode(sse(e)));
        } catch {
          /* client went away */
        }
      };
      try {
        const r = await runAssistant({ data, question, history: parseHistory(o.body.history), page, today: now.toISOString().slice(0, 10), model: cfg.model, turn: o.turn, onEvent: send, signal: o.signal });
        audit(o.db, { userId: o.user.id, actor, action: "assistant.question", subject: page ?? null, summary: `Asked: ${question.slice(0, 160)}`, details: { data: data.mode, model: cfg.model, toolsUsed: r.toolsUsed, stopReason: r.stopReason, answerChars: r.answer.length } });
      } catch (e) {
        const f = friendlyError(e);
        if (f.status >= 500) console.error("[releaseiq] assistant failed", e);
        send({ type: "error", message: f.message });
        audit(o.db, { userId: o.user.id, actor, action: "assistant.failed", subject: page ?? null, summary: `Question failed: ${question.slice(0, 160)}`, details: { data: data.mode, model: cfg.model, error: f.message } });
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}
