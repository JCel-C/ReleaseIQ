/**
 * The AI providers an organisation can bring its own key for. Pure (shared with the browser):
 * names, default models, and the checks on what an admin types in.
 *
 * Release Steward never uses a key of its own for customers: each organisation pays its provider directly.
 */

export type AiProviderId = "anthropic" | "openai" | "azure";

export interface AiProviderInfo {
  id: AiProviderId;
  name: string;
  /** Who writes the analysis, as shown next to it. */
  short: string;
  defaultModel: string | null;
  suggestedModels: string[];
  keyLabel: string;
  keyWhere: string;
  modelLabel: string;
  modelHelp: string;
  needsEndpoint: boolean;
  /** Where the data is processed, for the settings card. */
  processing: string;
}

export const AI_PROVIDERS: AiProviderInfo[] = [
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    short: "Claude",
    defaultModel: "claude-opus-5-5",
    suggestedModels: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    keyLabel: "Anthropic API key",
    keyWhere: "console.anthropic.com → API keys",
    modelLabel: "Model",
    modelHelp: "Opus writes the most thorough analysis; Sonnet and Haiku cost less.",
    needsEndpoint: false,
    processing: "Anthropic, in the United States",
  },
  {
    id: "openai",
    name: "OpenAI (ChatGPT models)",
    short: "OpenAI",
    defaultModel: null,
    suggestedModels: [],
    keyLabel: "OpenAI API key",
    keyWhere: "platform.openai.com → API keys",
    modelLabel: "Model",
    modelHelp: "The model name as your OpenAI account lists it. It must support structured outputs (JSON schema).",
    needsEndpoint: false,
    processing: "OpenAI, in the United States unless your OpenAI account says otherwise",
  },
  {
    id: "azure",
    name: "Microsoft Azure OpenAI",
    short: "Azure OpenAI",
    defaultModel: null,
    suggestedModels: [],
    keyLabel: "Azure OpenAI key",
    keyWhere: "Azure portal → your Azure OpenAI resource → Keys and Endpoint",
    modelLabel: "Deployment name",
    modelHelp: "The name of the model deployment in your Azure OpenAI resource. It must support structured outputs (JSON schema).",
    needsEndpoint: true,
    processing: "Microsoft Azure, in the region of your Azure OpenAI resource",
  },
];

export const providerInfo = (id: string | null | undefined): AiProviderInfo | null => AI_PROVIDERS.find((p) => p.id === id) ?? null;

export const DEFAULT_DAILY_LIMIT = 200;
export const MAX_DAILY_LIMIT = 5000;

/** Azure resource hosts only, so the server can't be pointed at an arbitrary address. */
const AZURE_HOST = /^[a-z0-9][a-z0-9-]{0,62}\.(openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/;

/** The Azure OpenAI endpoint as an origin (https://name.openai.azure.com), or an error message. */
export function parseAzureEndpoint(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return { ok: false, error: "Enter the endpoint of your Azure OpenAI resource" };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "The endpoint must be a web address, like https://your-resource.openai.azure.com" };
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.port || u.username || u.password || !AZURE_HOST.test(host))
    return { ok: false, error: "Use your Azure OpenAI resource's address, like https://your-resource.openai.azure.com" };
  return { ok: true, value: `https://${host}` };
}

/** Model names and deployment names: letters, digits and . _ - : / only. */
export const validModel = (m: string) => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(m);

/** The last four characters, to show which key is saved without showing it. */
export const keyHint = (key: string) => key.trim().slice(-4);
