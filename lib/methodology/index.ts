import { BLOCK_BY_ID, ENVIRONMENTS } from "./blocks";
import { BUILTIN_DEFS } from "./builtins";
import type { Conformance, ConformanceContext, GateDef, GateResult, Methodology, MethodologyDef, MethodologySummary, PracticeResult } from "./types";

/**
 * Delivery methodologies (SDLCs) and how well a change follows one.
 *
 * A methodology is data (MethodologyDef): practices built from parameterised blocks
 * (lib/methodology/blocks.ts), optional stage gates, roles that must always sign off, and a policy
 * preset. The built-ins (lib/methodology/builtins.ts) and each organisation's own methodologies
 * (lib/methodology/custom.ts, imported as YAML/JSON or built in the app) compile to the same
 * thing and are evaluated by the same pure, deterministic engine. Conformance is reported next to
 * the risk score and never changes it, so scores stay comparable across teams that work differently.
 */

export * from "./types";
export { BLOCKS, BLOCK_BY_ID, METRICS, ENVIRONMENTS } from "./blocks";
export { BUILTIN_DEFS } from "./builtins";

/** Turn a (validated) definition into something that can be evaluated. */
export function compile(def: MethodologyDef, o: { custom?: boolean; version?: number | null } = {}): Methodology {
  return {
    id: o.custom ? `custom:${def.id}` : def.id,
    name: def.name,
    short: def.short,
    summary: def.summary,
    practices: def.practices.map((p) => {
      const block = BLOCK_BY_ID.get(p.use);
      if (!block) throw new Error(`Unknown building block "${p.use}"`);
      const params = { ...Object.fromEntries(block.params.filter((s) => s.default !== undefined).map((s) => [s.key, s.default])), ...(p.params ?? {}) };
      return { id: p.id, use: p.use, params, name: p.name || block.name(params), why: p.why || block.why, weight: p.weight ?? 1, check: (c: ConformanceContext) => block.check(c, params) };
    }),
    gates: def.gates ?? [],
    requiredApprovals: def.requiredApprovals ?? [],
    preset: def.preset ?? [],
    custom: Boolean(o.custom),
    version: o.version ?? null,
    definition: def,
  };
}

export const METHODOLOGIES: Methodology[] = BUILTIN_DEFS.map((d) => compile(d));
export const METHODOLOGY_BY_ID = new Map(METHODOLOGIES.map((m) => [m.id, m]));

/** What browser components need (no functions). */
export const summarizeMethodology = (m: Methodology): MethodologySummary => ({
  id: m.id,
  name: m.name,
  short: m.short,
  summary: m.summary,
  practices: m.practices.map((p) => ({ id: p.id, name: p.name, why: p.why, weight: p.weight })),
  gates: m.gates,
  requiredApprovals: m.requiredApprovals,
  preset: m.preset,
  custom: m.custom,
  version: m.version,
});

/** Accepts built-in ids and common spellings ("Scrum", "agile", "continuous delivery", "V-model"…). */
export function normalizeMethodology(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (/^custom:[a-z][a-z0-9-]{1,40}$/.test(raw.trim())) return raw.trim();
  const v = raw.trim().toLowerCase().replace(/[\s_/()-]+/g, " ").trim();
  const aliases: Record<string, string> = {
    scrum: "scrum", agile: "scrum", "agile scrum": "scrum",
    kanban: "kanban",
    tdd: "tdd", "test driven development": "tdd", "test driven": "tdd",
    bdd: "bdd", "behaviour driven development": "bdd", "behavior driven development": "bdd",
    devops: "devops", "continuous delivery": "devops", cd: "devops", "ci cd": "devops", "devops continuous delivery": "devops",
    trunk: "trunk", "trunk based": "trunk", "trunk based development": "trunk",
    waterfall: "waterfall", "v model": "waterfall", "waterfall v model": "waterfall",
    safe: "safe", "scaled agile": "safe", "safe scaled agile": "safe",
  };
  return aliases[v] ?? (METHODOLOGY_BY_ID.has(v) ? v : null);
}

// ------------------------------------------------------------------ stage gates

function evaluateGate(g: GateDef, c: ConformanceContext, results: PracticeResult[]): GateResult {
  const blocked: string[] = [];
  const pending: string[] = [];
  const r = g.requires;
  for (const role of r.approvals ?? []) {
    const a = c.approvals?.find((x) => x.role === role);
    if (!c.approvals) pending.push(`${role} sign-off (no approval data)`);
    else if (a?.status === "approved") continue;
    else if (a?.status === "rejected") blocked.push(`${role} rejected`);
    else pending.push(`${role} sign-off`);
  }
  if (r.environment) {
    const want = ENVIRONMENTS.indexOf(r.environment as (typeof ENVIRONMENTS)[number]);
    const ok = c.deployedTo?.some((e) => e === r.environment || ENVIRONMENTS.indexOf(e as (typeof ENVIRONMENTS)[number]) > want);
    if (!ok) pending.push(`deployment to ${r.environment}`);
  }
  for (const pid of r.practices ?? []) {
    const res = results.find((x) => x.id === pid);
    if (!res || res.status === "met" || res.status === "na") continue;
    if (res.status === "missed") blocked.push(`${res.name}: not met`);
    else pending.push(`${res.name.charAt(0).toLowerCase()}${res.name.slice(1)} (partly met so far)`);
  }
  if (r.traced !== undefined) {
    const t = c.traceability;
    if (!t || t.total === 0) pending.push("work items to trace");
    else if (t.linked / t.total < r.traced) blocked.push(`${t.linked} of ${t.total} pull requests linked to work items (needs ${Math.round(r.traced * 100)}%)`);
  }
  if (r.pipeline) {
    const p = c.pipelines;
    if (!p || p.runs === 0) pending.push("a pipeline run");
    else if (p.failed) blocked.push(`${p.failed} pipeline${p.failed === 1 ? "" : "s"} failed`);
    else if (p.running || p.passed < p.runs) pending.push("pipelines to finish");
  }
  if (blocked.length) return { id: g.id, name: g.name, status: "blocked", detail: `Blocked: ${blocked.join("; ")}.` };
  if (pending.length) return { id: g.id, name: g.name, status: "pending", detail: `Waiting for ${pending.join("; ")}.` };
  return { id: g.id, name: g.name, status: "passed", detail: "All requirements met." };
}

// ------------------------------------------------------------------ conformance

/** How well one change follows a methodology (a built-in id, or a compiled methodology). */
export function evaluateConformance(methodology: string | Methodology, c: ConformanceContext): Conformance | null {
  const m = typeof methodology === "string" ? METHODOLOGY_BY_ID.get(methodology) : methodology;
  if (!m) return null;
  const results: PracticeResult[] = m.practices.map((p) => ({ id: p.id, name: p.name, weight: p.weight, ...p.check(c) }));
  const applicable = results.filter((r) => r.status !== "na");
  const totalWeight = applicable.reduce((a, r) => a + (r.weight ?? 1), 0);
  const score = applicable.length && totalWeight > 0 ? Math.round((applicable.reduce((a, r) => a + (r.weight ?? 1) * (r.status === "met" ? 1 : r.status === "partial" ? 0.5 : 0), 0) / totalWeight) * 100) : null;
  const level = score === null ? "Not enough data" : score >= 80 ? "Conforms" : score >= 50 ? "Partly" : "Off track";
  const missed = applicable.filter((r) => r.status === "missed").map((r) => r.name.toLowerCase());
  const summary =
    score === null
      ? `Not enough data yet to check ${m.short} practices.`
      : missed.length
        ? `${score}% conformance with ${m.short}. Missed: ${missed.join("; ")}.`
        : `${score}% conformance with ${m.short}.`;
  const gates = m.gates.map((g) => evaluateGate(g, c, results));
  let stage: string | null = null;
  for (const g of gates) {
    if (g.status !== "passed") break;
    stage = g.name;
  }
  return { methodology: { id: m.id, name: m.name, version: m.version }, score, level, results, summary, ...(gates.length ? { gates, stage } : {}) };
}
