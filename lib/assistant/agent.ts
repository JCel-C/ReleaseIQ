import type Anthropic from "@anthropic-ai/sdk";
import type { AssistantData } from "./data";
import { runTool, TOOL_LABEL, TOOLS, ToolInputError } from "./tools";

/**
 * Ask ReleaseIQ: an agent that answers questions about releases, PRs, risk, governance and
 * history by calling the read-only tools in ./tools.ts and writing a cited overview.
 *
 * The model call is injected (`turn`), so the loop is testable without the network; the
 * production implementation in ./client.ts streams text deltas from the Claude API.
 */

export type BetaMessage = Anthropic.Beta.BetaMessage;
export type TurnParams = Anthropic.Beta.MessageCreateParamsNonStreaming;
/** One model call. Calls onText for each streamed text delta and resolves to the final message. */
export type TurnFn = (params: TurnParams, onText: (delta: string) => void) => Promise<BetaMessage>;

export type AssistantEvent =
  | { type: "status"; text: string }
  | { type: "text"; text: string }
  | { type: "done"; toolsUsed: string[]; stopReason: string | null }
  | { type: "error"; message: string };

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export const MAX_TOOL_ROUNDS = 8;
export const MAX_HISTORY_TURNS = 12;

export function systemPrompt(mode: AssistantData["mode"], today: string): string {
  return `You are Ask ReleaseIQ, the assistant built into ReleaseIQ, a release governance product for regulated teams (banking, FinTech, insurance). You help release managers, engineering leads, CAB members and auditors understand release and pull request risk, policy gates, approvals, incidents and trends.

How to answer:
- Get facts from the tools. Never invent a score, name, count, policy result or date; if the data doesn't contain the answer, say so plainly and suggest where in ReleaseIQ to look.
- Call as many tools as the question needs. For broad questions start with get_overview; for a specific release or PR use get_change. When several lookups are independent, make the calls in parallel.
- Lead with the answer in one or two sentences, then the supporting detail. Use short sections or bullets for overviews. Keep it scannable: most answers fit in under 250 words; a full portfolio overview may run longer.
- Cite what you use: name the release or PR with its risk score and level, and link it with a markdown link to its page path, for example [payments-api v4.12.0](/releases/live-42). Only link to paths that appear in the tool results.
- Explain risk through its drivers and evidence (the engine is deterministic and explains every point). Say what would lower the risk when the data shows it: conditions, mitigations, missing approvals.
- Hard policy gates beat scores: a Blocked gate blocks a release whatever its score.
- You are read-only. You cannot approve, reject, change policies or record outcomes. If asked to, say where the user can do it in ReleaseIQ (Approvals, Policies, or the release's page).
- Plain English, sentence case, no jargon or filler. Use the user's own terms.

${mode === "demo" ? "This user has no connected GitHub repository, so the tools return the Contoso Bank demo data. Say once, briefly, that the answer uses demo data." : "The tools return this user's own data, imported from their connected GitHub repositories."}

Today is ${today}.`;
}

function userMessage(question: string, page?: string): string {
  const where = page ? `\n\n<context>The user is on the ReleaseIQ page ${page}. If the question says "this release", "this PR" or similar, it means the item on that page (its id is the last part of a /releases/ path).</context>` : "";
  return `${question.trim()}${where}`;
}

export interface RunOptions {
  data: AssistantData;
  question: string;
  history?: ChatTurn[];
  page?: string;
  today: string;
  model: string;
  turn: TurnFn;
  onEvent: (e: AssistantEvent) => void;
  signal?: AbortSignal;
}

export async function runAssistant(o: RunOptions): Promise<{ answer: string; toolsUsed: string[]; stopReason: string | null }> {
  // Earlier turns are replayed as plain text; the current turn keeps every block (thinking included) unchanged.
  const history = (o.history ?? []).filter((t) => t.content.trim()).slice(-MAX_HISTORY_TURNS);
  while (history.length && history[0].role !== "user") history.shift();
  const messages: Anthropic.Beta.BetaMessageParam[] = [...history.map((t) => ({ role: t.role, content: t.content })), { role: "user", content: userMessage(o.question, o.page) }];

  const toolsUsed: string[] = [];
  let answer = "";
  let stopReason: string | null = null;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    if (o.signal?.aborted) throw new Error("aborted");
    const res = await o.turn(
      {
        model: o.model,
        max_tokens: 16000,
        system: systemPrompt(o.data.mode, o.today),
        tools: round < MAX_TOOL_ROUNDS ? TOOLS : [],
        tool_choice: { type: "auto" },
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages,
      },
      (delta) => {
        answer += delta;
        o.onEvent({ type: "text", text: delta });
      },
    );
    stopReason = res.stop_reason;
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });

    if (res.stop_reason === "refusal") {
      const msg = "I can't help with that request. Try asking about a release, a pull request, approvals, policies or trends.";
      answer += (answer ? "\n\n" : "") + msg;
      o.onEvent({ type: "text", text: (answer === msg ? "" : "\n\n") + msg });
      break;
    }
    if (res.stop_reason === "max_tokens") {
      const msg = "\n\n_(The answer was cut short. Ask a narrower question for the rest.)_";
      answer += msg;
      o.onEvent({ type: "text", text: msg });
      break;
    }
    if (res.stop_reason === "pause_turn") continue;
    if (res.stop_reason !== "tool_use") break;

    const calls = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!calls.length) break;
    const labels = [...new Set(calls.map((c) => TOOL_LABEL[c.name] ?? "Looking that up"))];
    o.onEvent({ type: "status", text: labels.join(" · ") });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = calls.map((c) => {
      toolsUsed.push(c.name);
      try {
        return { type: "tool_result", tool_use_id: c.id, content: JSON.stringify(runTool(o.data, c.name, c.input)) };
      } catch (e) {
        const message = e instanceof ToolInputError ? e.message : "The lookup failed. Try a different question or a narrower filter.";
        if (!(e instanceof ToolInputError)) console.error("[releaseiq] assistant tool failed", c.name, e);
        return { type: "tool_result", tool_use_id: c.id, content: message, is_error: true };
      }
    });
    messages.push({ role: "user", content: results });
    if (answer && !answer.endsWith("\n")) {
      answer += "\n\n";
      o.onEvent({ type: "text", text: "\n\n" });
    }
  }

  o.onEvent({ type: "done", toolsUsed, stopReason });
  return { answer, toolsUsed, stopReason };
}
