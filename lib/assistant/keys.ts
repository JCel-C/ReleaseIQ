import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { decrypt, encrypt } from "../server/crypto";
import { AssistantError, callClaude, type AssistantConfig, type CallResult } from "./claude";
import { callOpenAI } from "./openai";
import { DEFAULT_DAILY_LIMIT, keyHint, MAX_DAILY_LIMIT, parseAzureEndpoint, providerInfo, validModel, type AiProviderId } from "./providers";

/**
 * Each organisation's own AI provider and key (Organisation → AI analysis). Release Steward never
 * uses a key of its own for customers, so the organisation pays its provider directly.
 * The key is encrypted at rest (SESSION_SECRET), never returned, and left out of exports (`key_enc`).
 */

interface Row {
  user_id: number;
  provider: AiProviderId;
  model: string;
  endpoint: string | null;
  key_enc: string;
  key_hint: string;
  daily_limit: number;
  updated_by: string;
  updated_at: string;
}

/** What admins and members may see: everything except the key. */
export interface AiProviderSummary {
  provider: AiProviderId;
  providerName: string;
  short: string;
  model: string;
  endpoint: string | null;
  keyHint: string;
  dailyLimit: number;
  updatedBy: string;
  updatedAt: string;
}

const row = (db: DatabaseSync, userId: number) => db.prepare(`SELECT * FROM ai_providers WHERE user_id = ?`).get(userId) as Row | undefined;

export function aiProviderSummary(db: DatabaseSync, userId: number): AiProviderSummary | null {
  const r = row(db, userId);
  if (!r) return null;
  const info = providerInfo(r.provider);
  return { provider: r.provider, providerName: info?.name ?? r.provider, short: info?.short ?? r.provider, model: r.model, endpoint: r.endpoint, keyHint: r.key_hint, dailyLimit: r.daily_limit, updatedBy: r.updated_by, updatedAt: r.updated_at };
}

/** The organisation's configuration for calls, or null when no key is saved (or it can't be read). */
export function orgAssistantConfig(db: DatabaseSync, userId: number): AssistantConfig | null {
  const r = row(db, userId);
  if (!r || !providerInfo(r.provider)) return null;
  let apiKey: string;
  try {
    apiKey = decrypt(r.key_enc);
  } catch {
    return null; // SESSION_SECRET changed: the admin saves the key again
  }
  return { provider: r.provider, apiKey, model: r.model, endpoint: r.endpoint, dailyLimit: r.daily_limit };
}

/** One structured call to whichever provider the organisation chose. */
export function callModel<T>(cfg: AssistantConfig, o: { context: string; task: string; schema: object; maxTokens?: number; schemaName?: string }): Promise<CallResult<T>> {
  return cfg.provider === "anthropic" ? callClaude<T>(cfg, o) : callOpenAI<T>(cfg, o);
}

const TEST_SCHEMA = { type: "object", additionalProperties: false, required: ["ok"], properties: { ok: { type: "boolean" } } } as const;

/** A tiny real call with the same request shape as a brief, so a wrong key, model or region shows up when saving. */
export async function testProvider(cfg: AssistantConfig): Promise<void> {
  await callModel(cfg, { context: "Connection test. There is no change to analyse.", task: 'Reply with {"ok": true}.', schema: TEST_SCHEMA, maxTokens: 2000, schemaName: "connection_test" });
}

export class AiKeyError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface SaveInput {
  provider?: unknown;
  apiKey?: unknown;
  model?: unknown;
  endpoint?: unknown;
  dailyLimit?: unknown;
}

/**
 * Check, test and save the organisation's provider. Leave `apiKey` out to keep the saved key
 * (same provider only). Nothing is saved unless the test call succeeds.
 */
export async function saveAiProvider(db: DatabaseSync, actor: { userId: number; login: string }, input: SaveInput, o: { now?: Date; test?: (cfg: AssistantConfig) => Promise<void> } = {}): Promise<AiProviderSummary> {
  const info = providerInfo(typeof input.provider === "string" ? input.provider : null);
  if (!info) throw new AiKeyError("Choose a provider");
  const existing = row(db, actor.userId);
  const typed = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (typed && (typed.length < 20 || typed.length > 400 || /\s/.test(typed))) throw new AiKeyError("That doesn't look like an API key. Paste the whole key, with no spaces.");
  let apiKey = typed;
  if (!apiKey) {
    if (!existing || existing.provider !== info.id) throw new AiKeyError(`Paste your ${info.keyLabel}`);
    try {
      apiKey = decrypt(existing.key_enc);
    } catch {
      throw new AiKeyError(`Paste your ${info.keyLabel} again: the saved one can't be read any more.`);
    }
  }
  const model = (typeof input.model === "string" ? input.model.trim() : "") || info.defaultModel || "";
  if (!model) throw new AiKeyError(`Enter the ${info.modelLabel.toLowerCase()}`);
  if (!validModel(model)) throw new AiKeyError(`The ${info.modelLabel.toLowerCase()} can only contain letters, digits and . _ - : /`);
  let endpoint: string | null = null;
  if (info.needsEndpoint) {
    const e = parseAzureEndpoint(input.endpoint);
    if (!e.ok) throw new AiKeyError(e.error);
    endpoint = e.value;
  }
  const limit = input.dailyLimit === undefined || input.dailyLimit === null || input.dailyLimit === "" ? existing?.daily_limit ?? DEFAULT_DAILY_LIMIT : Number(input.dailyLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DAILY_LIMIT) throw new AiKeyError(`The daily limit must be a whole number from 1 to ${MAX_DAILY_LIMIT}`);

  const cfg: AssistantConfig = { provider: info.id, apiKey, model, endpoint, dailyLimit: limit };
  try {
    await (o.test ?? testProvider)(cfg);
  } catch (e) {
    if (e instanceof AssistantError) throw new AiKeyError(`The test call didn't work, so nothing was saved. ${e.message}`, 422);
    throw e;
  }
  const now = (o.now ?? new Date()).toISOString();
  const hint = keyHint(apiKey);
  db.prepare(
    `INSERT INTO ai_providers (user_id, provider, model, endpoint, key_enc, key_hint, daily_limit, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET provider = excluded.provider, model = excluded.model, endpoint = excluded.endpoint, key_enc = excluded.key_enc, key_hint = excluded.key_hint, daily_limit = excluded.daily_limit, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(actor.userId, info.id, model, endpoint, encrypt(apiKey), hint, limit, actor.login, now);
  const changes = [
    !existing ? "added" : existing.provider !== info.id ? `changed from ${providerInfo(existing.provider)?.name ?? existing.provider}` : null,
    typed && existing ? "new key" : null,
    existing && existing.model !== model ? `model ${existing.model} → ${model}` : null,
    existing && existing.daily_limit !== limit ? `daily limit ${existing.daily_limit} → ${limit}` : null,
  ].filter(Boolean);
  audit(db, {
    userId: actor.userId,
    actor: actor.login,
    action: "ai.provider.saved",
    subject: info.id,
    summary: `AI provider ${info.name} saved (${changes.join(", ") || "tested again"}), model ${model}`,
    // No part of the key goes into the audit log (its entries are hashed into the chain).
    details: { provider: info.id, model, endpoint, dailyLimit: limit, newKey: !!typed },
    at: now,
  });
  return aiProviderSummary(db, actor.userId)!;
}

/** Remove the organisation's key. AI analysis stops until an admin adds one again. */
export function removeAiProvider(db: DatabaseSync, actor: { userId: number; login: string }, o: { now?: Date } = {}): boolean {
  const r = row(db, actor.userId);
  if (!r) return false;
  db.prepare(`DELETE FROM ai_providers WHERE user_id = ?`).run(actor.userId);
  audit(db, { userId: actor.userId, actor: actor.login, action: "ai.provider.removed", subject: r.provider, summary: `AI provider ${providerInfo(r.provider)?.name ?? r.provider} removed`, details: { provider: r.provider }, at: (o.now ?? new Date()).toISOString() });
  return true;
}
