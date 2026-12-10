import { createHmac, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { GitHubError, type GitHubClient } from "../server/github";
import { isPublic, webhookUrl } from "./publicUrl";

/** Events Release Steward subscribes to on each connected repository. */
export const WEBHOOK_EVENTS = ["push", "pull_request", "release"] as const;
const HOOK_PATH = "/api/webhooks/github";

export const webhookSecret = () => process.env.WEBHOOK_SECRET ?? "";

/** Verify GitHub's X-Hub-Signature-256 (HMAC-SHA256 of the raw body). */
export function verifySignature(rawBody: string, signature: string | null, secret = webhookSecret()): boolean {
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`);
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function signPayload(rawBody: string, secret = webhookSecret()) {
  return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
}

interface Hook {
  id: number;
  active: boolean;
  events: string[];
  config: { url?: string; content_type?: string };
}

export interface WebhookStatus {
  status: "active" | "failed" | "skipped";
  hookId?: number;
  url?: string;
  error?: string;
}

/**
 * Create or update Release Steward's webhook on a repository so it points at the current public URL.
 * Finds an existing Release Steward hook by its path, so a changed tunnel URL updates the same hook.
 */
export async function ensureWebhook(gh: GitHubClient, fullName: string): Promise<WebhookStatus> {
  if (!webhookSecret()) return { status: "skipped", error: "WEBHOOK_SECRET is not set" };
  if (!isPublic()) return { status: "skipped", error: "No public https URL yet (start the tunnel or set PUBLIC_URL)" };
  const url = webhookUrl();
  const config = { url, content_type: "json", secret: webhookSecret(), insecure_ssl: "0" };
  try {
    const hooks = await gh.get<Hook[]>(`/repos/${fullName}/hooks?per_page=100`);
    const ours = hooks.find((h) => h.config.url?.endsWith(HOOK_PATH));
    if (ours) {
      const h = await gh.send<Hook>("PATCH", `/repos/${fullName}/hooks/${ours.id}`, { active: true, events: [...WEBHOOK_EVENTS], config });
      return { status: "active", hookId: h.id, url };
    }
    const h = await gh.send<Hook>("POST", `/repos/${fullName}/hooks`, { name: "web", active: true, events: [...WEBHOOK_EVENTS], config });
    return { status: "active", hookId: h.id, url };
  } catch (e) {
    const msg = e instanceof GitHubError && e.status === 404 ? "No admin access to this repository's webhooks (needs repo admin rights)" : e instanceof Error ? e.message : String(e);
    return { status: "failed", url, error: msg };
  }
}

/** Remove Release Steward's webhook from a repository (by id, or found by its path). Returns an error message, or null. */
export async function removeWebhook(gh: GitHubClient, fullName: string, hookId: number | null): Promise<string | null> {
  try {
    let id = hookId;
    if (!id) id = (await gh.get<Hook[]>(`/repos/${fullName}/hooks?per_page=100`)).find((h) => h.config.url?.endsWith(HOOK_PATH))?.id ?? null;
    if (id) await gh.send("DELETE", `/repos/${fullName}/hooks/${id}`);
    return null;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return null; // already gone, or the repository is
    return e instanceof Error ? e.message : String(e);
  }
}

export function saveWebhookStatus(db: DatabaseSync, repositoryId: number, s: WebhookStatus) {
  db.prepare(
    `INSERT INTO repository_webhooks (repository_id, hook_id, url, status, last_error, updated_at)
     VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(repository_id) DO UPDATE SET hook_id = COALESCE(excluded.hook_id, hook_id), url = excluded.url, status = excluded.status,
       last_error = excluded.last_error, updated_at = excluded.updated_at`,
  ).run(repositoryId, s.hookId ?? null, s.url ?? null, s.status, s.error ?? null);
}

export function markDelivery(db: DatabaseSync, repositoryId: number) {
  db.prepare(
    `INSERT INTO repository_webhooks (repository_id, status, last_delivery_at) VALUES (?, 'active', strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(repository_id) DO UPDATE SET last_delivery_at = excluded.last_delivery_at`,
  ).run(repositoryId);
}

export function webhookStatusFor(db: DatabaseSync, repositoryId: number) {
  return db.prepare(`SELECT hook_id, url, status, last_error, last_delivery_at, updated_at FROM repository_webhooks WHERE repository_id = ?`).get(repositoryId) as unknown as
    | { hook_id: number | null; url: string | null; status: string; last_error: string | null; last_delivery_at: string | null; updated_at: string }
    | undefined;
}
