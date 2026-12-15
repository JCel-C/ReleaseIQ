import { AssistantError, SYSTEM_PROMPT, type AssistantConfig, type CallResult } from "./claude";

/**
 * OpenAI and Azure OpenAI, with the organisation's own key: one Chat Completions call with a strict
 * JSON schema (structured outputs). No SDK, like the other integrations. The host is fixed
 * (api.openai.com) or an Azure resource checked by parseAzureEndpoint, so data only goes where the
 * admin chose. Prompt caching is automatic on both for a repeated prefix (system prompt + record).
 */

interface ChatResponse {
  model?: string;
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  error?: { message?: string; code?: string };
}

const TIMEOUT_MS = 120_000;

function target(cfg: AssistantConfig): { url: string; headers: Record<string, string>; name: string } {
  if (cfg.provider === "azure") {
    if (!cfg.endpoint) throw new AssistantError("Azure OpenAI needs an endpoint. An admin can add it under Organisation → AI analysis.", 503);
    return { url: `${cfg.endpoint}/openai/v1/chat/completions`, headers: { "api-key": cfg.apiKey }, name: "Azure OpenAI" };
  }
  return { url: "https://api.openai.com/v1/chat/completions", headers: { Authorization: `Bearer ${cfg.apiKey}` }, name: "OpenAI" };
}

export async function callOpenAI<T>(cfg: AssistantConfig, o: { context: string; task: string; schema: object; maxTokens?: number; schemaName?: string }): Promise<CallResult<T>> {
  const t = target(cfg);
  const body = {
    model: cfg.model,
    max_completion_tokens: o.maxTokens ?? 16000,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `<record>\n${o.context}\n</record>\n\n${o.task}` },
    ],
    response_format: { type: "json_schema", json_schema: { name: o.schemaName ?? "answer", strict: true, schema: o.schema } },
  };
  let res: Response;
  try {
    res = await globalThis.fetch(t.url, { method: "POST", headers: { ...t.headers, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") throw new AssistantError(`${t.name} took too long to answer. Try again.`, 504);
    throw new AssistantError(`${t.name} couldn't be reached.`, 502);
  }
  const json = (await res.json().catch(() => ({}))) as ChatResponse;
  if (!res.ok) {
    const detail = json.error?.message ? `: ${json.error.message.slice(0, 200)}` : "";
    if (res.status === 401) throw new AssistantError(`${t.name} refused your organisation's API key. An admin can check it under Organisation → AI analysis.`, 502);
    if (res.status === 403) throw new AssistantError(`${t.name} says your organisation's key can't use "${cfg.model}"${detail}`, 502);
    if (res.status === 404) throw new AssistantError(`${t.name} doesn't know the ${cfg.provider === "azure" ? "deployment" : "model"} "${cfg.model}". An admin can change it under Organisation → AI analysis.`, 502);
    if (res.status === 429) throw new AssistantError(`${t.name} is busy right now, or your account has reached its limit or quota. Try again in a minute.`, 429);
    if (res.status === 400) throw new AssistantError(`${t.name} rejected the request${detail}`, 502);
    throw new AssistantError(`${t.name} couldn't answer (${res.status}).`, 502);
  }
  const choice = json.choices?.[0];
  if (choice?.message?.refusal) throw new AssistantError(`${t.name} declined to answer this one.`, 422);
  if (choice?.finish_reason === "content_filter") throw new AssistantError(`${t.name}'s content filter stopped this answer.`, 422);
  if (choice?.finish_reason === "length") throw new AssistantError(`${t.name}'s answer was cut off. Try a narrower question.`, 502);
  let data: T;
  try {
    data = JSON.parse(choice?.message?.content ?? "") as T;
  } catch {
    throw new AssistantError(`${t.name}'s answer couldn't be read.`, 502);
  }
  const u = json.usage ?? {};
  return { data, model: json.model || cfg.model, usage: { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, cacheRead: u.prompt_tokens_details?.cached_tokens ?? 0 } };
}
