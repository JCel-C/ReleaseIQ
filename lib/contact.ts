import { BRAND } from "./brand";

/**
 * Where people can write to: general questions (hello), help with the product (support) and billing.
 * Each defaults to the hosted service's mailbox (hello@releasesteward.com, …); a self-hosted copy
 * sets CONTACT_EMAIL, SUPPORT_EMAIL and BILLING_EMAIL, or "off" to hide one. Pure: pass the
 * environment in. The privacy and security contacts are the LEGAL_* settings (lib/legal.ts).
 */
export interface ContactConfig {
  hello: string | null;
  support: string | null;
  billing: string | null;
}

const pick = (v: string | undefined, fallback: string): string | null => {
  const t = v?.trim();
  if (!t) return fallback;
  if (t.toLowerCase() === "off") return null;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(t) ? t : fallback;
};

export function contactConfig(env: Record<string, string | undefined> = process.env): ContactConfig {
  return {
    hello: pick(env.CONTACT_EMAIL, `hello@${BRAND.domain}`),
    support: pick(env.SUPPORT_EMAIL, `support@${BRAND.domain}`),
    billing: pick(env.BILLING_EMAIL, `billing@${BRAND.domain}`),
  };
}
