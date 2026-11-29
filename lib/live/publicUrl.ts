/**
 * The app's public URL (used for the OAuth callback and GitHub webhooks).
 *  1. PUBLIC_URL / APP_URL if set to an https URL, otherwise
 *  2. discovered from a Cloudflare quick tunnel (cloudflared --metrics, GET /quicktunnel), otherwise
 *  3. APP_URL or http://localhost:3000.
 */

const g = globalThis as unknown as { __releaseiqPublicUrl?: { url: string | null; source: string; checkedAt: number } };
const cache = (g.__releaseiqPublicUrl ??= { url: null, source: "unset", checkedAt: 0 });

const clean = (u: string) => u.replace(/\/+$/, "");

function configured(): string | null {
  const v = process.env.PUBLIC_URL || process.env.APP_URL;
  return v && /^https:\/\//.test(v) ? clean(v) : null;
}

/** Synchronous best-known value. */
export function publicUrl(): string {
  return configured() ?? cache.url ?? clean(process.env.APP_URL || "http://localhost:3000");
}

export function publicUrlSource(): string {
  return configured() ? "env" : cache.url ? cache.source : "local";
}

/** Ask cloudflared for the quick-tunnel hostname. Returns the URL if it changed, else null. */
export async function refreshPublicUrl(): Promise<string | null> {
  if (configured()) return null;
  const metrics = process.env.TUNNEL_METRICS_URL;
  if (!metrics) return null;
  try {
    const res = await fetch(`${clean(metrics)}/quicktunnel`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const { hostname } = (await res.json()) as { hostname?: string };
    cache.checkedAt = Date.now();
    if (!hostname) return null;
    const url = `https://${hostname}`;
    if (url === cache.url) return null;
    cache.url = url;
    cache.source = "cloudflare-quick-tunnel";
    return url;
  } catch {
    return null;
  }
}

export const webhookUrl = () => `${publicUrl()}/api/webhooks/github`;
export const isPublic = () => publicUrl().startsWith("https://");
