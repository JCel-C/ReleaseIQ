import Anthropic from "@anthropic-ai/sdk";
import type { TurnFn } from "./agent";

/** Claude API configuration for Ask ReleaseIQ (see .env.example). */
export function assistantConfig() {
  return {
    configured: Boolean(process.env.ANTHROPIC_API_KEY),
    model: process.env.ASSISTANT_MODEL || "claude-opus-5-5",
    maxQuestionsPerHour: Number(process.env.ASSISTANT_MAX_QUESTIONS_PER_HOUR ?? 60),
  };
}

let client: Anthropic | null = null;

/** Production model call: streams text deltas, resolves to the final message. */
export const claudeTurn: TurnFn = async (params, onText) => {
  client ??= new Anthropic();
  const stream = client.beta.messages.stream(params);
  stream.on("text", onText);
  return stream.finalMessage();
};

/** Map an API failure to something a user can act on. */
export function friendlyError(e: unknown): { message: string; status: number } {
  if (e instanceof Anthropic.AuthenticationError) return { message: "The Claude API key is invalid. Ask your admin to check ANTHROPIC_API_KEY.", status: 503 };
  if (e instanceof Anthropic.PermissionDeniedError) return { message: "The Claude API key isn't allowed to use this model. Ask your admin to check ASSISTANT_MODEL.", status: 503 };
  if (e instanceof Anthropic.RateLimitError) return { message: "Ask ReleaseIQ is busy right now. Try again in a minute.", status: 429 };
  if (e instanceof Anthropic.BadRequestError) return { message: "Ask ReleaseIQ couldn't process that question. Try rephrasing it.", status: 400 };
  if (e instanceof Anthropic.APIConnectionError) return { message: "Couldn't reach the Claude API. Check this server's internet connection.", status: 502 };
  if (e instanceof Anthropic.APIError) return { message: "The Claude API had a problem. Try again shortly.", status: 502 };
  return { message: "Something went wrong answering that question.", status: 500 };
}
