import type { DatabaseSync } from "node:sqlite";

/**
 * "Request a demo" from the public home page. Validation is pure (shared with the form); storing
 * is rate-limited per email address so the public endpoint can't be used to flood the console.
 * Requests belong to the platform, not to a workspace: PLATFORM_ADMINS follow them up in /platform.
 */

export const DEMO_ROLES = ["CIO", "CTO", "CISO", "CRO", "Head of engineering", "Release or change manager", "Engineer", "Other"] as const;
export const DEMO_TEAM_SIZES = ["1–20", "21–100", "101–500", "500+"] as const;
export const DEMO_INTERESTS = ["Release risk scoring", "Policies and approvals", "Audit evidence", "Our own delivery methodology", "Jira or Azure DevOps", "CI/CD pipelines", "Microsoft Entra sign-in"] as const;
export const DEMO_STATUSES = ["new", "contacted", "closed"] as const;
export type DemoStatus = (typeof DEMO_STATUSES)[number];

export interface DemoRequestInput {
  name: string;
  email: string;
  company: string;
  role?: string | null;
  teamSize?: string | null;
  interests?: string[];
  message?: string | null;
  source?: string | null;
}

export interface DemoRequest extends Required<Omit<DemoRequestInput, "interests">> {
  id: number;
  interests: string[];
  status: DemoStatus;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
}

/** Free-mail domains: allowed, but flagged so the platform team can prioritise work addresses. */
const FREE_MAIL = /@(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|aol|gmx|mail)\.[a-z.]+$/i;
export const isWorkEmail = (email: string) => !FREE_MAIL.test(email.trim());

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Field-level errors, or the cleaned request. Pure: the browser form uses it too. */
export function validateDemoRequest(raw: unknown): { ok: true; value: DemoRequestInput } | { ok: false; errors: Record<string, string> } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const name = clean(r.name, 120);
  const email = clean(r.email, 200).toLowerCase();
  const company = clean(r.company, 160);
  const role = clean(r.role, 60) || null;
  const teamSize = clean(r.teamSize, 20) || null;
  const message = typeof r.message === "string" ? r.message.replace(/\r\n/g, "\n").trim().slice(0, 2000) || null : null;
  const source = clean(r.source, 40) || null;
  const interests = Array.isArray(r.interests) ? [...new Set(r.interests.filter((i): i is string => typeof i === "string" && (DEMO_INTERESTS as readonly string[]).includes(i)))] : [];
  if (name.length < 2) errors.name = "Tell us your name";
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) errors.email = "Enter a valid work email";
  if (company.length < 2) errors.company = "Tell us your organisation";
  if (role && !(DEMO_ROLES as readonly string[]).includes(role)) errors.role = "Choose a role from the list";
  if (teamSize && !(DEMO_TEAM_SIZES as readonly string[]).includes(teamSize)) errors.teamSize = "Choose a team size from the list";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, email, company, role, teamSize, interests, message, source } };
}

export class DemoRequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Store a validated request. At most 3 per email address in 24 hours. */
export function saveDemoRequest(db: DatabaseSync, input: DemoRequestInput, now: Date = new Date()): DemoRequest {
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const recent = db.prepare(`SELECT COUNT(*) AS n FROM demo_requests WHERE email = ? AND created_at >= ?`).get(input.email, since) as { n: number };
  if (recent.n >= 3) throw new DemoRequestError("We already have your request. We'll be in touch soon.", 429);
  const res = db
    .prepare(`INSERT INTO demo_requests (name, email, company, role, team_size, interests, message, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(input.name, input.email, input.company, input.role ?? null, input.teamSize ?? null, JSON.stringify(input.interests ?? []), input.message ?? null, input.source ?? null, now.toISOString());
  return getDemoRequest(db, Number(res.lastInsertRowid))!;
}

type Row = { id: number; name: string; email: string; company: string; role: string | null; team_size: string | null; interests: string; message: string | null; source: string | null; status: DemoStatus; handled_by: string | null; handled_at: string | null; created_at: string };
const toRequest = (r: Row): DemoRequest => ({
  id: r.id, name: r.name, email: r.email, company: r.company, role: r.role, teamSize: r.team_size,
  interests: (() => { try { return JSON.parse(r.interests) as string[]; } catch { return []; } })(),
  message: r.message, source: r.source, status: r.status, handledBy: r.handled_by, handledAt: r.handled_at, createdAt: r.created_at,
});

export function getDemoRequest(db: DatabaseSync, id: number): DemoRequest | null {
  const r = db.prepare(`SELECT * FROM demo_requests WHERE id = ?`).get(id) as Row | undefined;
  return r ? toRequest(r) : null;
}

/** Newest first; open ones (new, contacted) before closed ones. */
export function listDemoRequests(db: DatabaseSync, o: { limit?: number } = {}): DemoRequest[] {
  return (db.prepare(`SELECT * FROM demo_requests ORDER BY CASE status WHEN 'closed' THEN 1 ELSE 0 END, id DESC LIMIT ?`).all(o.limit ?? 200) as Row[]).map(toRequest);
}

export function setDemoRequestStatus(db: DatabaseSync, id: number, status: DemoStatus, by: string, now: Date = new Date()): DemoRequest {
  if (!(DEMO_STATUSES as readonly string[]).includes(status)) throw new DemoRequestError("Unknown status");
  const res = db.prepare(`UPDATE demo_requests SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?`).run(status, status === "new" ? null : by, status === "new" ? null : now.toISOString(), id);
  if (!res.changes) throw new DemoRequestError("Not found", 404);
  return getDemoRequest(db, id)!;
}
