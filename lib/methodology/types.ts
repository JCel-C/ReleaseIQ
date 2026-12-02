import type { SignalSnapshot } from "../engine/types";
import type { PolicyMode } from "../governance/policies";

/** Shared types for delivery methodologies (lib/methodology). */

export type PracticeStatus = "met" | "partial" | "missed" | "na";

export interface ConformanceContext {
  kind: "release" | "pr";
  signals: SignalSnapshot;
  /** All required approvals given for this assessment; null when unknown. */
  approvalsComplete?: boolean | null;
  /** The approvals for this assessment, by role; undefined when unknown. */
  approvals?: { role: string; status: "pending" | "approved" | "rejected" }[] | null;
  /** Pull requests referencing a Jira / Azure Boards work item; undefined when unknown. */
  traceability?: { linked: number; total: number } | null;
  /** Latest CI/CD run per pipeline for the change (lib/pipelines); undefined when unknown. */
  pipelines?: { runs: number; passed: number; failed: number; running: number } | null;
  /** Environments a successful deployment reached (lib/pipelines); undefined when unknown. */
  deployedTo?: string[] | null;
}

export interface PracticeResult {
  id: string;
  name: string;
  status: PracticeStatus;
  detail: string;
  weight?: number;
}

export interface PresetEntry {
  key: string; // policy key, lib/governance/policies.ts
  mode: PolicyMode;
  params?: Record<string, number>;
}

/** A practice in a definition: a building block with parameters. */
export interface PracticeDef {
  id: string;
  use: string; // block id (lib/methodology/blocks.ts)
  name?: string;
  why?: string;
  params?: Record<string, unknown>;
  /** Relative importance in the conformance score (default 1). */
  weight?: number;
}

/** A stage gate: requirements a change meets before it moves on (e.g. "UAT sign-off"). */
export interface GateDef {
  id: string;
  name: string;
  requires: {
    approvals?: string[]; // roles that must approve
    environment?: string; // deployed to (or beyond)
    practices?: string[]; // practice ids that must be met
    traced?: number; // share of PRs linked to work items
    pipeline?: boolean; // latest pipeline runs passed
  };
}

/** A methodology as data: what organisations import, version and assign to repositories. */
export interface MethodologyDef {
  id: string;
  name: string;
  short: string;
  summary: string;
  practices: PracticeDef[];
  gates?: GateDef[];
  /** Roles whose approval every change needs, on top of the ones the risk engine asks for. */
  requiredApprovals?: string[];
  preset?: PresetEntry[];
}

export interface Practice {
  id: string;
  name: string;
  why: string;
  weight: number;
  use: string;
  params: Record<string, unknown>;
  check: (c: ConformanceContext) => { status: PracticeStatus; detail: string };
}

/** A compiled methodology, ready to evaluate. */
export interface Methodology {
  id: string;
  name: string;
  short: string;
  summary: string;
  practices: Practice[];
  gates: GateDef[];
  requiredApprovals: string[];
  preset: PresetEntry[];
  custom: boolean;
  version: number | null;
  definition: MethodologyDef;
}

export type GateStatus = "passed" | "pending" | "blocked";
export interface GateResult {
  id: string;
  name: string;
  status: GateStatus;
  detail: string;
}

export interface Conformance {
  methodology: { id: string; name: string; version?: number | null };
  score: number | null; // 0-100 over the practices that apply; null if none apply
  level: "Conforms" | "Partly" | "Off track" | "Not enough data";
  results: PracticeResult[];
  summary: string;
  gates?: GateResult[];
  /** The last gate passed in order, or null when none (or no gates). */
  stage?: string | null;
}

/** What browser components need about a methodology (no functions). */
export interface MethodologySummary {
  id: string;
  name: string;
  short: string;
  summary: string;
  practices: { id: string; name: string; why: string; weight: number }[];
  gates: GateDef[];
  requiredApprovals: string[];
  preset: PresetEntry[];
  custom: boolean;
  version: number | null;
}
