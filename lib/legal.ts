import type { DatabaseSync } from "node:sqlite";
import { audit } from "./governance/audit";

/**
 * The legal pages (Terms, Privacy, DPA, sub-processors, security) are written once in
 * components/legal/content.ts and filled with these details, so the operating company sets its own
 * name, address and contacts in .env.local. Bump LEGAL_VERSION when the documents change in
 * substance: every organisation's owner is then asked to accept the new version.
 */
export const LEGAL_VERSION = "2026-12-09.2";
export const LEGAL_UPDATED = "11 December 2026";

export interface LegalConfig {
  company: string; // operating company, e.g. "Release Steward (Pty) Ltd"
  details: string | null; // registration number and registered address
  email: string | null; // privacy / legal contact
  securityEmail: string | null; // vulnerability reports
  governingLaw: string | null; // e.g. "South Africa"
  hosting: string; // where customer data is hosted
}

const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function legalConfig(env: Record<string, string | undefined> = process.env): LegalConfig {
  const email = clean(env.LEGAL_CONTACT_EMAIL);
  return {
    company: clean(env.LEGAL_COMPANY_NAME) ?? "Release Steward",
    details: clean(env.LEGAL_COMPANY_DETAILS),
    email,
    securityEmail: clean(env.LEGAL_SECURITY_EMAIL) ?? email,
    governingLaw: clean(env.LEGAL_GOVERNING_LAW),
    hosting: clean(env.LEGAL_HOSTING) ?? "servers operated by Release Steward",
  };
}

/** Details still to fill in before the documents are complete (shown to platform admins only). */
export function missingLegalDetails(cfg = legalConfig()): string[] {
  const missing: string[] = [];
  if (cfg.company === "Release Steward") missing.push("LEGAL_COMPANY_NAME (your registered company name)");
  if (!cfg.details) missing.push("LEGAL_COMPANY_DETAILS (registration number and address)");
  if (!cfg.email) missing.push("LEGAL_CONTACT_EMAIL (privacy and legal contact)");
  if (!cfg.governingLaw) missing.push("LEGAL_GOVERNING_LAW (e.g. South Africa)");
  return missing;
}

export function hasAccepted(db: DatabaseSync, workspaceId: number, version = LEGAL_VERSION): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM legal_acceptances WHERE user_id = ? AND version = ?`).get(workspaceId, version));
}

export function lastAcceptance(db: DatabaseSync, workspaceId: number): { version: string; actor: string; acceptedAt: string } | null {
  const r = db.prepare(`SELECT version, actor, accepted_at FROM legal_acceptances WHERE user_id = ? ORDER BY id DESC LIMIT 1`).get(workspaceId) as unknown as { version: string; actor: string; accepted_at: string } | undefined;
  return r ? { version: r.version, actor: r.actor, acceptedAt: r.accepted_at } : null;
}

/** Record that `actor` accepted the current documents for the workspace (idempotent per version). */
export function acceptLegal(db: DatabaseSync, workspaceId: number, actor: string, o: { ip?: string | null; now?: Date; version?: string } = {}): void {
  const version = o.version ?? LEGAL_VERSION;
  if (hasAccepted(db, workspaceId, version)) return;
  const at = (o.now ?? new Date()).toISOString();
  db.prepare(`INSERT INTO legal_acceptances (user_id, actor, version, accepted_at, ip) VALUES (?,?,?,?,?)`).run(workspaceId, actor, version, at, o.ip ?? null);
  audit(db, { userId: workspaceId, actor, action: "legal.accepted", subject: version, summary: `${actor} accepted the Terms of Service, Privacy Policy and Data Processing Agreement (version ${version})`, details: { version } });
}
