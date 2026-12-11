/**
 * Microsoft identity platform + Microsoft Graph, without an SDK: app-only tokens (client
 * credentials), user lookup, sendMail, and the authorization-code exchange for sign-in.
 *
 * Permissions on the workspace's app registration (admin consent):
 *   Application  User.Read.All   look up the person being added
 *   Application  Mail.Send       send the welcome email from the sender mailbox
 *   Delegated    openid, profile, email   Sign in with Microsoft
 */

export const LOGIN = "https://login.microsoftonline.com";
export const GRAPH = "https://graph.microsoft.com/v1.0";

export interface AppCreds {
  tenant: string; // GUID or domain
  clientId: string;
  clientSecret: string;
}

export class EntraError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

async function call(url: string, init: RequestInit, label: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new EntraError(`Couldn't reach ${label}: ${e instanceof Error ? e.message : "network error"}`);
  }
  const text = await res.text();
  let body: Record<string, unknown> | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text.slice(0, 200) };
  }
  return { status: res.status, body };
}

/** Payload of a JWT (no signature check: only used on tokens received directly from Microsoft over TLS). */
export function jwtPayload(token: string): Record<string, unknown> {
  const part = token.split(".")[1];
  if (!part) throw new EntraError("Malformed token from Microsoft");
  return JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
}

const aadError = (b: Record<string, unknown> | null) => {
  const code = String(b?.error ?? "");
  const desc = String(b?.error_description ?? "").split(/\r?\n/)[0];
  if (/AADSTS90002|AADSTS900023/.test(desc)) return "Tenant not found. Check the tenant ID or domain.";
  if (/AADSTS700016/.test(desc)) return "Application (client) ID not found in that tenant.";
  if (/AADSTS7000215|AADSTS7000222/.test(desc)) return "The client secret is wrong or has expired.";
  return desc || code || "Microsoft rejected the request";
};

/** App-only Graph token; also returns the tenant GUID from the token. */
export async function appToken(c: AppCreds): Promise<{ token: string; tenantId: string }> {
  const body = new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: "client_credentials", scope: "https://graph.microsoft.com/.default" });
  const r = await call(`${LOGIN}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body }, "Microsoft Entra");
  if (r.status !== 200 || typeof r.body?.access_token !== "string") throw new EntraError(aadError(r.body), 400);
  const token = r.body.access_token;
  const tid = String(jwtPayload(token).tid ?? "");
  return { token, tenantId: tid };
}

const graphError = (status: number, b: Record<string, unknown> | null, what: string) => {
  const e = (b?.error ?? {}) as { code?: string; message?: string };
  if (status === 403 || e.code === "Authorization_RequestDenied" || e.code === "ErrorAccessDenied")
    return `Microsoft Graph refused to ${what} (${e.code ?? 403}). Grant the app registration the permission and admin consent.`;
  return `Microsoft Graph couldn't ${what}: ${e.message ?? `HTTP ${status}`}`;
};

export interface DirectoryUser {
  id: string;
  displayName: string | null;
  mail: string | null;
  userPrincipalName: string | null;
  jobTitle: string | null;
  department: string | null;
  accountEnabled: boolean;
  userType: string | null;
}

const SELECT = "id,displayName,mail,userPrincipalName,jobTitle,department,accountEnabled,userType";

/** Find a person by work email (UPN, or primary SMTP address). null when not in the directory. */
export async function findUser(token: string, email: string): Promise<DirectoryUser | null> {
  const h = { Authorization: `Bearer ${token}` };
  const direct = await call(`${GRAPH}/users/${encodeURIComponent(email)}?$select=${SELECT}`, { headers: h }, "Microsoft Graph");
  if (direct.status === 200) return direct.body as unknown as DirectoryUser;
  if (direct.status !== 404) throw new EntraError(graphError(direct.status, direct.body, "look up users (User.Read.All)"), direct.status === 403 ? 403 : 502);
  const q = email.replace(/'/g, "''");
  const search = await call(`${GRAPH}/users?$filter=${encodeURIComponent(`mail eq '${q}' or userPrincipalName eq '${q}'`)}&$select=${SELECT}&$top=2`, { headers: h }, "Microsoft Graph");
  if (search.status !== 200) throw new EntraError(graphError(search.status, search.body, "look up users (User.Read.All)"), search.status === 403 ? 403 : 502);
  const v = (search.body?.value as DirectoryUser[] | undefined) ?? [];
  return v[0] ?? null;
}

export async function sendMail(token: string, sender: string, m: { to: string; subject: string; html: string; replyTo?: string }): Promise<void> {
  const r = await call(
    `${GRAPH}/users/${encodeURIComponent(sender)}/sendMail`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { subject: m.subject, body: { contentType: "HTML", content: m.html }, toRecipients: [{ emailAddress: { address: m.to } }], ...(m.replyTo ? { replyTo: [{ emailAddress: { address: m.replyTo } }] } : {}) }, saveToSentItems: true }),
    },
    "Microsoft Graph",
  );
  if (r.status !== 202 && r.status !== 200) throw new EntraError(graphError(r.status, r.body, `send email as ${sender} (Mail.Send)`), r.status === 403 ? 403 : 502);
}

/** Authorization-code exchange for Sign in with Microsoft; returns the id_token claims. */
export async function redeemCode(c: AppCreds, code: string, redirectUri: string): Promise<Record<string, unknown>> {
  const body = new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri, scope: "openid profile email" });
  const r = await call(`${LOGIN}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body }, "Microsoft Entra");
  if (r.status !== 200 || typeof r.body?.id_token !== "string") throw new EntraError(aadError(r.body), 400);
  return jwtPayload(r.body.id_token);
}

export function authorizeUrl(c: { tenant: string; clientId: string }, o: { redirectUri: string; state: string; nonce: string; loginHint?: string }): string {
  const p = new URLSearchParams({ client_id: c.clientId, response_type: "code", redirect_uri: o.redirectUri, response_mode: "query", scope: "openid profile email", state: o.state, nonce: o.nonce, prompt: "select_account" });
  if (o.loginHint) p.set("login_hint", o.loginHint);
  return `${LOGIN}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${p}`;
}
