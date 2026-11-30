import type Anthropic from "@anthropic-ai/sdk";
import type { AssistantData, ChangeFilter } from "./data";

/**
 * Read-only tools the assistant can call. Each one maps to an AssistantData read.
 * Inputs stream eagerly, so the API does not validate them: every input is checked here
 * before it touches the data layer, and a bad input comes back to the model as an error.
 */

const LEVELS = ["Low", "Medium", "High", "Critical"];
const DECISIONS = ["Approve", "Approve with conditions", "Delay", "Block"];

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "get_overview",
    description:
      "Portfolio overview: connected repositories, release KPIs (this week vs last, average open risk, change failure rate), risk distribution, policy gate counts, pending approvals, the highest-risk open PRs and the latest releases. Start here for broad questions like 'what needs my attention' or 'how are we doing'.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_changes",
    description:
      "List releases and pull requests with their risk score, level, AI recommendation and status, newest first. Filter by kind, risk level, decision or repository. Use it to find items, then call get_change for details.",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["release", "pr", "all"], description: "Default all." },
        levels: { type: "array", items: { type: "string", enum: LEVELS }, description: "Only these risk levels." },
        decision: { type: "string", enum: DECISIONS, description: "Only this recommendation." },
        repository: { type: "string", description: "Substring of the repository or service name." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_change",
    description:
      "Full assessment of one release or PR: risk score and the drivers behind it with evidence, confidence, business and technical impact, blast radius, rollback plan, recommendation and conditions, policy gate results, approvals and similar past releases. The id comes from list_changes or the page the user is on, e.g. 'live-42', 'pr-3-118' or 'rel-2481'.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Change id, e.g. live-42, pr-3-118 or rel-2481." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_governance",
    description: "Policy gates and approvals: how many open changes are Compliant, Need action or are Blocked, which policies they break, and every pending approval request with its role.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_analytics",
    description: "Trends over the last 12 weeks: average and maximum risk, decisions per week, the most common risk drivers, average risk per service, release outcomes and change failure rate.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_incidents",
    description: "Recorded incidents with severity, customer impact, timing and the releases linked to them.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_audit_log",
    description: "Recent audit trail events (approvals, policy changes, syncs, assessments, deliveries), newest first. Filter by action prefix such as 'approval' or 'policy', or by free text.",
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", description: "Action prefix, e.g. approval, policy, sync, delivery." },
        search: { type: "string", description: "Free-text match on summary, subject or actor." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 30." },
      },
      additionalProperties: false,
    },
  },
].map((t) => ({ ...t, eager_input_streaming: true }) as Anthropic.Beta.BetaTool);

/** Plain-English label for the "working on it" line in the UI. */
export const TOOL_LABEL: Record<string, string> = {
  get_overview: "Reading the portfolio overview",
  list_changes: "Looking through releases and pull requests",
  get_change: "Reading the full assessment",
  get_governance: "Checking policy gates and approvals",
  get_analytics: "Reading 12-week trends",
  list_incidents: "Checking incident history",
  get_audit_log: "Searching the audit trail",
};

export class ToolInputError extends Error {}

const obj = (v: unknown): Record<string, unknown> => {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new ToolInputError("Input must be an object.");
  return v as Record<string, unknown>;
};
const optString = (o: Record<string, unknown>, k: string, max = 200) => {
  const v = o[k];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolInputError(`'${k}' must be a string.`);
  return v.slice(0, max);
};
const optInt = (o: Record<string, unknown>, k: string, min: number, max: number, dflt: number) => {
  const v = o[k];
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v)) throw new ToolInputError(`'${k}' must be an integer.`);
  return Math.min(max, Math.max(min, v));
};
const oneOf = <T extends string>(v: string | undefined, allowed: readonly T[], k: string): T | undefined => {
  if (v === undefined) return undefined;
  const hit = allowed.find((a) => a.toLowerCase() === v.toLowerCase());
  if (!hit) throw new ToolInputError(`'${k}' must be one of: ${allowed.join(", ")}.`);
  return hit;
};

/** Run one tool call. Returns the JSON result, or throws ToolInputError / returns a not-found note. */
export function runTool(data: AssistantData, name: string, input: unknown): unknown {
  const o = obj(input);
  switch (name) {
    case "get_overview":
      return data.overview();
    case "list_changes": {
      const levels = o.levels;
      if (levels !== undefined && (!Array.isArray(levels) || levels.some((l) => typeof l !== "string"))) throw new ToolInputError("'levels' must be an array of strings.");
      const f: ChangeFilter = {
        kind: oneOf(optString(o, "kind"), ["release", "pr", "all"] as const, "kind") ?? "all",
        levels: (levels as string[] | undefined)?.map((l) => oneOf(l, LEVELS, "levels")!),
        decision: oneOf(optString(o, "decision"), DECISIONS, "decision"),
        repository: optString(o, "repository"),
        limit: optInt(o, "limit", 1, 50, 20),
      };
      return data.listChanges(f);
    }
    case "get_change": {
      const id = optString(o, "id", 80);
      if (!id) throw new ToolInputError("'id' is required.");
      return data.getChange(id.trim()) ?? { notFound: true, message: `No release or PR with id '${id}'. Use list_changes to find the right id.` };
    }
    case "get_governance":
      return data.governance();
    case "get_analytics":
      return data.analytics();
    case "list_incidents":
      return data.incidents();
    case "get_audit_log":
      return data.auditLog({ action: optString(o, "action", 40), search: optString(o, "search", 100), limit: optInt(o, "limit", 1, 100, 30) });
    default:
      throw new ToolInputError(`Unknown tool '${name}'.`);
  }
}
