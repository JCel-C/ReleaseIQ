import { appToken, EntraError, sendMail } from "./entra/graph";
import { contactConfig } from "./contact";

/**
 * Email sent by Release Steward itself (not by a customer's workspace): today, demo request
 * notifications and confirmations. Uses one app registration in the operator's Microsoft 365 tenant
 * with the Mail.Send application permission, limited to the sender mailbox (docs/DEMO_REQUESTS.md).
 *
 *   MAIL_TENANT_ID, MAIL_CLIENT_ID, MAIL_CLIENT_SECRET   the app registration
 *   MAIL_SENDER                                          mailbox to send from (default: CONTACT_EMAIL, hello@…)
 *
 * Off unless all three credentials are set. Never throws to callers that use `trySend`.
 */
export interface PlatformMailConfig {
  tenant: string;
  clientId: string;
  clientSecret: string;
  sender: string;
}

const val = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function platformMailConfig(env: Record<string, string | undefined> = process.env): PlatformMailConfig | null {
  const tenant = val(env.MAIL_TENANT_ID);
  const clientId = val(env.MAIL_CLIENT_ID);
  const clientSecret = val(env.MAIL_CLIENT_SECRET);
  const sender = val(env.MAIL_SENDER) ?? contactConfig(env).hello;
  if (!tenant || !clientId || !clientSecret || !sender) return null;
  return { tenant, clientId, clientSecret, sender };
}

/** What the platform console shows (no secrets). */
export function platformMailStatus(env: Record<string, string | undefined> = process.env): { configured: boolean; sender: string | null } {
  const c = platformMailConfig(env);
  return { configured: Boolean(c), sender: c?.sender ?? null };
}

const g = globalThis as unknown as { __riqMailToken?: { key: string; token: string; until: number } };

async function token(c: PlatformMailConfig, now: number): Promise<string> {
  const key = `${c.tenant}|${c.clientId}`;
  const cached = g.__riqMailToken;
  if (cached && cached.key === key && cached.until > now) return cached.token;
  const { token } = await appToken({ tenant: c.tenant, clientId: c.clientId, clientSecret: c.clientSecret });
  g.__riqMailToken = { key, token, until: now + 45 * 60_000 }; // Microsoft tokens last ~60 minutes
  return token;
}

export async function sendPlatformMail(m: { to: string; subject: string; html: string; replyTo?: string }, o: { cfg?: PlatformMailConfig | null; now?: number } = {}): Promise<void> {
  const c = o.cfg === undefined ? platformMailConfig() : o.cfg;
  if (!c) throw new EntraError("Email isn't set up (MAIL_TENANT_ID, MAIL_CLIENT_ID, MAIL_CLIENT_SECRET)", 503);
  await sendMail(await token(c, o.now ?? Date.now()), c.sender, m);
}

/** For tests: forget the cached token. */
export function resetMailToken(): void {
  delete g.__riqMailToken;
}
