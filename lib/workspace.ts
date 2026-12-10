import type { DatabaseSync } from "node:sqlite";
import { audit } from "./governance/audit";
import { POLICY_BY_KEY } from "./governance/policies";
import { getPolicySettings, savePolicySetting } from "./governance/store";
import { publish } from "./live/bus";
import { CURRENCIES, DEFAULT_COSTS, type CostDefaults, type Currency } from "./downtime";
import { methodologyFor as assignedMethodology, type RepoMethodology } from "./methodology/assign";
import { resolveMethodology, resolveMethodologyId } from "./methodology/custom";

export type { RepoMethodology };

/**
 * Workspace settings: currency and default downtime costs, the default delivery methodology,
 * the methodology of each repository and the downtime cost of each service. Every change is
 * audited and announced on the bus so open screens refresh.
 */

export interface WorkspaceSettings {
  currency: Currency;
  defaultMethodology: string | null;
  costByCriticality: CostDefaults;
  /** AI analysis with Claude (lib/assistant). Off until an admin turns it on: it sends change data to Anthropic. */
  aiEnabled: boolean;
}

export class SettingsError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const DEFAULTS: WorkspaceSettings = { currency: "USD", defaultMethodology: null, costByCriticality: { ...DEFAULT_COSTS }, aiEnabled: false };

const changed = (db: DatabaseSync, userId: number, actor: string, action: string, subject: string, summary: string, details: Record<string, unknown>) => {
  audit(db, { userId, actor, action, subject, summary, details });
  publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: summary });
};

export function getSettings(db: DatabaseSync, userId: number): WorkspaceSettings {
  const row = db.prepare(`SELECT settings FROM workspace_settings WHERE user_id = ?`).get(userId) as unknown as { settings: string } | undefined;
  let s: Partial<WorkspaceSettings> = {};
  try {
    s = row ? JSON.parse(row.settings) : {};
  } catch {
    s = {};
  }
  return {
    currency: (CURRENCIES as readonly string[]).includes(s.currency as string) ? (s.currency as Currency) : DEFAULTS.currency,
    defaultMethodology: s.defaultMethodology && resolveMethodology(db, userId, s.defaultMethodology) ? s.defaultMethodology : null,
    costByCriticality: { ...DEFAULTS.costByCriticality, ...(s.costByCriticality ?? {}) },
    aiEnabled: s.aiEnabled === true,
  };
}

const money = (v: unknown, what: string) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) throw new SettingsError(`${what} must be a number between 0 and 1,000,000,000`);
  return Math.round(v * 100) / 100;
};

export function saveSettings(db: DatabaseSync, userId: number, actor: string, input: Record<string, unknown>): WorkspaceSettings {
  const before = getSettings(db, userId);
  const next: WorkspaceSettings = { ...before, costByCriticality: { ...before.costByCriticality } };
  if (input.currency !== undefined) {
    if (!(CURRENCIES as readonly string[]).includes(input.currency as string)) throw new SettingsError(`Currency must be one of ${CURRENCIES.join(", ")}`);
    next.currency = input.currency as Currency;
  }
  if (input.defaultMethodology !== undefined) {
    if (input.defaultMethodology === null || input.defaultMethodology === "") next.defaultMethodology = null;
    else {
      const id = resolveMethodologyId(db, userId, input.defaultMethodology);
      if (!id) throw new SettingsError("Unknown methodology");
      next.defaultMethodology = id;
    }
  }
  if (input.costByCriticality !== undefined) {
    const c = input.costByCriticality as Record<string, unknown>;
    if (!c || typeof c !== "object") throw new SettingsError("costByCriticality must be an object");
    for (const k of ["high", "medium", "low"] as const) if (c[k] !== undefined) next.costByCriticality[k] = money(c[k], `Default cost for ${k} criticality`);
  }
  if (input.aiEnabled !== undefined) {
    if (typeof input.aiEnabled !== "boolean") throw new SettingsError("aiEnabled must be true or false");
    next.aiEnabled = input.aiEnabled;
  }
  db.prepare(`INSERT INTO workspace_settings (user_id, settings, updated_by, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(user_id) DO UPDATE SET settings = excluded.settings, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(userId, JSON.stringify(next), actor);
  const parts: string[] = [];
  if (next.currency !== before.currency) parts.push(`currency ${before.currency} → ${next.currency}`);
  if (next.defaultMethodology !== before.defaultMethodology) parts.push(`default methodology ${name(db, userId, before.defaultMethodology)} → ${name(db, userId, next.defaultMethodology)}`);
  for (const k of ["high", "medium", "low"] as const) if (next.costByCriticality[k] !== before.costByCriticality[k]) parts.push(`${k}-criticality cost/h ${before.costByCriticality[k]} → ${next.costByCriticality[k]}`);
  if (next.aiEnabled !== before.aiEnabled) parts.push(`AI analysis ${next.aiEnabled ? "turned on" : "turned off"}`);
  if (parts.length) changed(db, userId, actor, "settings.updated", "Workspace settings", `Settings: ${parts.join("; ")}`, { before, after: next });
  return next;
}

const name = (db: DatabaseSync, userId: number, id: string | null) => (id ? resolveMethodology(db, userId, id)?.short ?? id : "none");

// ------------------------------------------------------------------ methodology per repository

/** Setting in Release Steward, else `methodology:` in the repository's .releasesteward.yml, else the workspace default. */
export function methodologyFor(db: DatabaseSync, userId: number, repositoryId: number, settings = getSettings(db, userId)): RepoMethodology {
  return assignedMethodology(db, userId, repositoryId, settings.defaultMethodology);
}

export function setRepositoryMethodology(db: DatabaseSync, userId: number, actor: string, repositoryId: number, methodology: unknown): RepoMethodology {
  const repo = db.prepare(`SELECT full_name FROM repositories WHERE id = ? AND user_id = ?`).get(repositoryId, userId) as unknown as { full_name: string } | undefined;
  if (!repo) throw new SettingsError("Repository not found", 404);
  const before = methodologyFor(db, userId, repositoryId);
  if (methodology === null || methodology === "") db.prepare(`DELETE FROM repository_methodology WHERE repository_id = ?`).run(repositoryId);
  else {
    const id = resolveMethodologyId(db, userId, methodology);
    if (!id) throw new SettingsError("Unknown methodology");
    db.prepare(`INSERT INTO repository_methodology (repository_id, methodology, set_by) VALUES (?, ?, ?) ON CONFLICT(repository_id) DO UPDATE SET methodology = excluded.methodology, set_by = excluded.set_by, set_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(repositoryId, id, actor);
  }
  const after = methodologyFor(db, userId, repositoryId);
  if (after.methodology !== before.methodology || after.source !== before.source)
    changed(db, userId, actor, "settings.methodology", repo.full_name, `${repo.full_name}: methodology ${name(db, userId, before.methodology)} → ${name(db, userId, after.methodology)} (${after.source})`, { repositoryId, before, after });
  return after;
}

/** Apply a methodology's policy preset to the workspace's policies (each change audited by savePolicySetting). */
export function applyPreset(db: DatabaseSync, userId: number, actor: string, methodology: unknown): { applied: number } {
  const id = resolveMethodologyId(db, userId, methodology);
  const m = id ? resolveMethodology(db, userId, id) : null;
  if (!m) throw new SettingsError("Unknown methodology", 404);
  const current = new Map(getPolicySettings(db, userId).map((s) => [s.key, s]));
  let applied = 0;
  for (const p of m.preset) {
    const def = POLICY_BY_KEY.get(p.key);
    if (!def) continue;
    const cur = current.get(p.key)!;
    savePolicySetting(db, userId, actor, p.key, p.mode, { ...cur.params, ...(p.params ?? {}) });
    applied++;
  }
  audit(db, { userId, actor, action: "settings.preset_applied", subject: m.name, summary: `Applied the ${m.short} policy preset (${applied} policies)`, details: { methodology: m.id, version: m.version, preset: m.preset } });
  return { applied };
}

// ------------------------------------------------------------------ downtime cost per service

export function serviceCosts(db: DatabaseSync, userId: number): Record<string, number> {
  const rows = db.prepare(`SELECT service, cost_per_hour FROM service_costs WHERE user_id = ?`).all(userId) as unknown as { service: string; cost_per_hour: number }[];
  return Object.fromEntries(rows.map((r) => [r.service, r.cost_per_hour]));
}

const SERVICE_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export function setServiceCost(db: DatabaseSync, userId: number, actor: string, service: unknown, costPerHour: unknown): Record<string, number> {
  const id = typeof service === "string" ? service.trim().toLowerCase() : "";
  if (!SERVICE_ID.test(id)) throw new SettingsError("Unknown service");
  const before = serviceCosts(db, userId)[id];
  const { currency } = getSettings(db, userId);
  if (costPerHour === null) db.prepare(`DELETE FROM service_costs WHERE user_id = ? AND service = ?`).run(userId, id);
  else {
    const v = money(costPerHour, "Cost per hour");
    db.prepare(`INSERT INTO service_costs (user_id, service, cost_per_hour, set_by) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, service) DO UPDATE SET cost_per_hour = excluded.cost_per_hour, set_by = excluded.set_by, set_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(userId, id, v, actor);
  }
  const after = serviceCosts(db, userId)[id];
  if (after !== before) changed(db, userId, actor, "settings.service_cost", id, `${id}: downtime cost ${before ?? "default"} → ${after ?? "default"} ${currency}/hour`, { service: id, before: before ?? null, after: after ?? null, currency });
  return serviceCosts(db, userId);
}
