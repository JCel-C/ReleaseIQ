import type { RiskLevel } from "./engine/types";
import type { GraphNode, ReleaseImpact } from "./graph/types";

/**
 * Cost of downtime for a release's blast radius. Pure and deterministic.
 *
 *   if it fails  = outage hours × (cost/h of the released service + Σ likelihood × cost/h of each impacted service)
 *   expected     = chance of failure × if it fails
 *   worst case   = worst-case outage hours × (cost/h of the released service + Σ cost/h of every impacted service)
 *
 * Chance of failure comes from similar past releases when there are enough outcomes, otherwise from a
 * default per risk level. Outage time = time to detect + the engine's rollback estimate.
 */

export type Criticality = "high" | "medium" | "low";
export type CostDefaults = Record<Criticality, number>;
export type RollbackLevel = "Low" | "Medium" | "High" | "Very high";

export const CURRENCIES = ["USD", "ZAR", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Default downtime cost per hour by criticality (USD-scale placeholders; admins should set their own). */
export const DEFAULT_COSTS: CostDefaults = { high: 10_000, medium: 2_500, low: 500 };

/** Default chance a release at this risk level causes an incident, until your own outcomes say otherwise. */
export const FAILURE_RATE: Record<RiskLevel, number> = { Low: 0.01, Medium: 0.05, High: 0.18, Critical: 0.4 };

/** Hours to restore service by rollback complexity: [expected, worst case]. Matches the engine's estimates. */
export const ROLLBACK_HOURS: Record<RollbackLevel, [number, number]> = { Low: [0.1, 0.25], Medium: [0.33, 0.5], High: [1, 2], "Very high": [3, 8] };
export const DETECT_HOURS: [number, number] = [0.25, 0.5];
export const MIN_SIMILAR_OUTCOMES = 3;

export interface CostLine {
  service: string;
  label: string;
  relation: "released" | "direct" | "indirect";
  likelihood: number; // chance it's affected if the release fails
  costPerHour: number;
  costSource: "set" | "default";
  criticality: Criticality;
  ifFails: number;
}

export interface DowntimeEstimate {
  currency: Currency;
  chanceOfFailure: number;
  chanceSource: "similar releases" | "risk level";
  outageHours: { expected: number; worst: number };
  expected: number;
  ifFails: number;
  worstCase: number;
  lines: CostLine[];
  assumptions: string[];
  missingCosts: number; // services using a default cost
}

export interface DowntimeInput {
  impact: Pick<ReleaseImpact, "service" | "impacted">;
  /** The released service's node, for its label and criticality. */
  serviceNode?: Pick<GraphNode, "label" | "criticality"> | null;
  riskLevel: RiskLevel;
  rollback: RollbackLevel;
  currency: Currency;
  defaults: CostDefaults;
  /** Cost per hour explicitly set for a service id. */
  costs: Record<string, number>;
  /** From similar past releases (lib/memory). */
  history?: { withOutcome: number; badRate: number | null } | null;
}

const crit = (c?: string | null): Criticality => (c === "high" || c === "low" ? c : "medium");
const round2 = (n: number) => Math.round(n * 100) / 100;

export function estimateDowntime(i: DowntimeInput): DowntimeEstimate {
  const fromHistory = i.history && i.history.withOutcome >= MIN_SIMILAR_OUTCOMES && i.history.badRate !== null;
  const chance = fromHistory ? i.history!.badRate! : FAILURE_RATE[i.riskLevel];
  const [rbE, rbW] = ROLLBACK_HOURS[i.rollback] ?? ROLLBACK_HOURS.Medium;
  const hours = { expected: round2(DETECT_HOURS[0] + rbE), worst: round2(DETECT_HOURS[1] + rbW) };

  const costFor = (id: string, c?: string | null) => (i.costs[id] !== undefined ? { cost: i.costs[id], source: "set" as const } : { cost: i.defaults[crit(c)], source: "default" as const });

  const self = costFor(i.impact.service, i.serviceNode?.criticality);
  const lines: CostLine[] = [
    { service: i.impact.service, label: i.serviceNode?.label ?? i.impact.service, relation: "released", likelihood: 1, costPerHour: self.cost, costSource: self.source, criticality: crit(i.serviceNode?.criticality), ifFails: Math.round(hours.expected * self.cost) },
  ];
  for (const s of i.impact.impacted) {
    if (s.kind === "external") continue; // third-party services don't go down because our release failed
    const c = costFor(s.id, s.criticality);
    lines.push({ service: s.id, label: s.label, relation: s.depth === 1 ? "direct" : "indirect", likelihood: s.likelihood, costPerHour: c.cost, costSource: c.source, criticality: crit(s.criticality), ifFails: Math.round(hours.expected * c.cost * s.likelihood) });
  }

  const weightedPerHour = lines.reduce((a, l) => a + l.costPerHour * l.likelihood, 0);
  const fullPerHour = lines.reduce((a, l) => a + l.costPerHour, 0);
  const ifFails = Math.round(hours.expected * weightedPerHour);
  const missing = lines.filter((l) => l.costSource === "default").length;

  return {
    currency: i.currency,
    chanceOfFailure: chance,
    chanceSource: fromHistory ? "similar releases" : "risk level",
    outageHours: hours,
    expected: Math.round(chance * ifFails),
    ifFails,
    worstCase: Math.round(hours.worst * fullPerHour),
    lines,
    missingCosts: missing,
    assumptions: [
      fromHistory
        ? `Chance of failure ${Math.round(chance * 100)}%: from ${i.history!.withOutcome} similar past releases with a recorded outcome.`
        : `Chance of failure ${Math.round(chance * 100)}%: default for ${i.riskLevel.toLowerCase()} risk until there are ${MIN_SIMILAR_OUTCOMES}+ similar releases with outcomes.`,
      `Outage ${fmtHours(hours.expected)} (worst case ${fmtHours(hours.worst)}): time to notice plus ${i.rollback.toLowerCase()}-complexity rollback.`,
      "Downstream services are weighted by how likely they are to be affected; the worst case assumes all of them go down.",
      missing ? `${missing} of ${lines.length} service${lines.length === 1 ? " uses" : "s use"} a default cost by criticality. Set real costs on the Services page.` : "Every service has its own cost per hour.",
    ],
  };
}

export function fmtHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return mins ? `${whole} h ${mins} min` : `${whole} h`;
}

const SYMBOL: Record<Currency, string> = { USD: "$", ZAR: "R", EUR: "€", GBP: "£" };
const group = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * "$1,234", "R8,750", "$1.3M". Formatted by hand rather than with Intl, so the server and every
 * browser produce exactly the same text (Intl's compact output differs between ICU versions,
 * which broke hydration).
 */
export function fmtMoney(amount: number, currency: Currency, compact = false): string {
  const sym = SYMBOL[currency] ?? `${currency} `;
  const sign = amount < 0 ? "-" : "";
  const a = Math.abs(amount);
  if (compact && a >= 1_000_000) return `${sign}${sym}${(a / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (compact && a >= 10_000) return `${sign}${sym}${(a / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${sign}${sym}${group(a)}`;
}
