import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { POLICY_BY_KEY } from "../governance/policies";
import { APPROVAL_ROLES } from "../roles";
import { BLOCK_BY_ID, BLOCKS, ENVIRONMENTS, METRIC_BY_ID, METRICS, type ParamSpec } from "./blocks";
import type { GateDef, MethodologyDef, PracticeDef, PresetEntry } from "./types";

/**
 * The methodology definition format: validation with field-level errors, YAML/JSON import and
 * export, and a JSON Schema for authoring in an editor. Pure; runs in the browser too.
 */

export interface DefinitionError {
  path: string;
  message: string;
}
export type Validation = { ok: true; def: MethodologyDef; errors: [] } | { ok: false; def: null; errors: DefinitionError[] };

export const BUILTIN_IDS = ["scrum", "kanban", "tdd", "bdd", "devops", "trunk", "waterfall", "safe"];
const SLUG = /^[a-z][a-z0-9-]{1,40}$/;
/** Practice and gate ids can be a single letter. */
const PID = /^[a-z][a-z0-9-]{0,40}$/;
const LIMITS = { practices: 40, gates: 12, name: 80, short: 24, summary: 400, practiceName: 120, why: 300 };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** Accept camelCase and snake_case keys (YAML authors often write required_approvals). */
const pick = (o: Record<string, unknown>, key: string) => o[key] ?? o[key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)];

function checkParam(spec: ParamSpec, v: unknown, path: string, errors: DefinitionError[]): unknown {
  const bad = (m: string) => {
    errors.push({ path, message: m });
    return undefined;
  };
  const range = (n: number) => (spec.min !== undefined && n < spec.min ? bad(`must be at least ${spec.min}`) : spec.max !== undefined && n > spec.max ? bad(`must be at most ${spec.max}`) : n);
  switch (spec.type) {
    case "number":
    case "days":
    case "hours":
      return typeof v === "number" && Number.isFinite(v) ? range(v) : bad("must be a number");
    case "ratio":
      if (typeof v !== "number" || !Number.isFinite(v)) return bad("must be a number between 0 and 1");
      if (v > 1 && v <= 100) return bad(`must be between 0 and 1 (write ${v / 100} for ${v}%)`);
      return v < 0 || v > 1 ? bad("must be between 0 and 1") : v;
    case "boolean":
      return typeof v === "boolean" ? v : bad("must be true or false");
    case "weekdays":
      return Array.isArray(v) && v.length > 0 && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? [...new Set(v as number[])].sort() : bad("must be a list of weekdays as numbers, 0 = Sunday … 6 = Saturday");
    case "metric":
      return typeof v === "string" && METRIC_BY_ID.has(v) ? v : bad(`must be one of: ${METRICS.map((m) => m.id).join(", ")}`);
    case "environment":
      return typeof v === "string" && (ENVIRONMENTS as readonly string[]).includes(v) ? v : bad(`must be one of: ${ENVIRONMENTS.join(", ")}`);
    case "role":
      return typeof v === "string" && (APPROVAL_ROLES as readonly string[]).includes(v) ? v : bad(`must be one of: ${APPROVAL_ROLES.join(", ")}`);
  }
}

function roles(v: unknown, path: string, errors: DefinitionError[]): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    errors.push({ path, message: "must be a list of roles" });
    return [];
  }
  v.forEach((r, i) => {
    if (typeof r !== "string" || !(APPROVAL_ROLES as readonly string[]).includes(r)) errors.push({ path: `${path}[${i}]`, message: `"${String(r)}" isn't a role. Use one of: ${APPROVAL_ROLES.join(", ")}` });
  });
  return [...new Set(v.filter((r): r is string => typeof r === "string" && (APPROVAL_ROLES as readonly string[]).includes(r)))];
}

/** Check a definition (already parsed from YAML/JSON). `opts.custom` reserves the built-in ids. */
export function validateDefinition(input: unknown, opts: { custom?: boolean } = {}): Validation {
  const errors: DefinitionError[] = [];
  if (!isObj(input)) return { ok: false, def: null, errors: [{ path: "", message: "A methodology must be an object with id, name and practices" }] };

  const id = str(input.id).toLowerCase();
  if (!SLUG.test(id)) errors.push({ path: "id", message: "must be a short id: lowercase letters, numbers and dashes, starting with a letter (e.g. contoso-delivery)" });
  else if (opts.custom && BUILTIN_IDS.includes(id)) errors.push({ path: "id", message: `"${id}" is a built-in methodology. Choose another id, e.g. ${id}-contoso` });
  const name = str(input.name);
  if (name.length < 2 || name.length > LIMITS.name) errors.push({ path: "name", message: `must be 2 to ${LIMITS.name} characters` });
  const short = str(input.short) || name.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 6) || id;
  if (short.length > LIMITS.short) errors.push({ path: "short", message: `must be at most ${LIMITS.short} characters` });
  const summary = str(input.summary);
  if (summary.length > LIMITS.summary) errors.push({ path: "summary", message: `must be at most ${LIMITS.summary} characters` });

  // practices
  const practices: PracticeDef[] = [];
  const raw = input.practices;
  if (!Array.isArray(raw) || raw.length === 0) errors.push({ path: "practices", message: "add at least one practice" });
  else if (raw.length > LIMITS.practices) errors.push({ path: "practices", message: `at most ${LIMITS.practices} practices` });
  else
    raw.forEach((p, i) => {
      const at = `practices[${i}]`;
      if (!isObj(p)) return errors.push({ path: at, message: "must be an object with id and use" });
      const pid = str(p.id).toLowerCase();
      if (!PID.test(pid)) errors.push({ path: `${at}.id`, message: "must be a short id: lowercase letters, numbers and dashes" });
      else if (practices.some((x) => x.id === pid)) errors.push({ path: `${at}.id`, message: `"${pid}" is used twice` });
      const use = str(p.use);
      const block = BLOCK_BY_ID.get(use);
      if (!block) return errors.push({ path: `${at}.use`, message: `"${use}" isn't a building block. Use one of: ${BLOCKS.map((b) => b.id).join(", ")}` });
      const params: Record<string, unknown> = {};
      const given = p.params === undefined ? {} : p.params;
      if (!isObj(given)) errors.push({ path: `${at}.params`, message: "must be an object" });
      else {
        for (const k of Object.keys(given)) if (!block.params.some((s) => s.key === k)) errors.push({ path: `${at}.params.${k}`, message: `${block.label} has no setting "${k}"${block.params.length ? `. Settings: ${block.params.map((s) => s.key).join(", ")}` : ""}` });
        for (const spec of block.params) {
          if (given[spec.key] === undefined) {
            if (spec.default !== undefined) params[spec.key] = spec.default;
            continue;
          }
          const v = checkParam(spec, given[spec.key], `${at}.params.${spec.key}`, errors);
          if (v !== undefined) params[spec.key] = v;
        }
        if (use === "rule" && typeof params.max !== "number" && typeof params.min !== "number") errors.push({ path: `${at}.params`, message: "a custom rule needs max or min" });
      }
      const weight = p.weight === undefined ? undefined : typeof p.weight === "number" && p.weight >= 0.1 && p.weight <= 10 ? p.weight : (errors.push({ path: `${at}.weight`, message: "must be a number from 0.1 to 10" }), undefined);
      const pname = str(p.name);
      if (pname.length > LIMITS.practiceName) errors.push({ path: `${at}.name`, message: `must be at most ${LIMITS.practiceName} characters` });
      const why = str(p.why);
      if (why.length > LIMITS.why) errors.push({ path: `${at}.why`, message: `must be at most ${LIMITS.why} characters` });
      practices.push({ id: pid, use, ...(pname ? { name: pname } : {}), ...(why ? { why } : {}), ...(Object.keys(params).length ? { params } : {}), ...(weight !== undefined ? { weight } : {}) });
    });

  // gates
  const gates: GateDef[] = [];
  const rawGates = input.gates;
  if (rawGates !== undefined) {
    if (!Array.isArray(rawGates)) errors.push({ path: "gates", message: "must be a list" });
    else if (rawGates.length > LIMITS.gates) errors.push({ path: "gates", message: `at most ${LIMITS.gates} gates` });
    else
      rawGates.forEach((g, i) => {
        const at = `gates[${i}]`;
        if (!isObj(g)) return errors.push({ path: at, message: "must be an object with id, name and requires" });
        const gid = str(g.id).toLowerCase();
        if (!PID.test(gid)) errors.push({ path: `${at}.id`, message: "must be a short id: lowercase letters, numbers and dashes" });
        else if (gates.some((x) => x.id === gid)) errors.push({ path: `${at}.id`, message: `"${gid}" is used twice` });
        const gname = str(g.name);
        if (gname.length < 2 || gname.length > LIMITS.name) errors.push({ path: `${at}.name`, message: `must be 2 to ${LIMITS.name} characters` });
        const req = g.requires;
        const requires: GateDef["requires"] = {};
        if (!isObj(req)) errors.push({ path: `${at}.requires`, message: "say what the gate needs: approvals, environment, practices, traced or pipeline" });
        else {
          for (const k of Object.keys(req)) if (!["approvals", "environment", "practices", "traced", "pipeline"].includes(k)) errors.push({ path: `${at}.requires.${k}`, message: `unknown requirement "${k}". Use approvals, environment, practices, traced or pipeline` });
          if (req.approvals !== undefined) requires.approvals = roles(req.approvals, `${at}.requires.approvals`, errors);
          if (req.environment !== undefined) {
            if (typeof req.environment === "string" && (ENVIRONMENTS as readonly string[]).includes(req.environment)) requires.environment = req.environment;
            else errors.push({ path: `${at}.requires.environment`, message: `must be one of: ${ENVIRONMENTS.join(", ")}` });
          }
          if (req.practices !== undefined) {
            if (!Array.isArray(req.practices)) errors.push({ path: `${at}.requires.practices`, message: "must be a list of practice ids" });
            else {
              requires.practices = req.practices.map((x) => String(x).toLowerCase());
              requires.practices.forEach((pid, j) => {
                if (!practices.some((p) => p.id === pid)) errors.push({ path: `${at}.requires.practices[${j}]`, message: `no practice with id "${pid}"` });
              });
            }
          }
          if (req.traced !== undefined) {
            if (typeof req.traced === "number" && req.traced >= 0 && req.traced <= 1) requires.traced = req.traced;
            else errors.push({ path: `${at}.requires.traced`, message: "must be a number between 0 and 1" });
          }
          if (req.pipeline !== undefined) {
            if (typeof req.pipeline === "boolean") requires.pipeline = req.pipeline;
            else errors.push({ path: `${at}.requires.pipeline`, message: "must be true or false" });
          }
          if (!Object.keys(requires).length && !errors.some((e) => e.path.startsWith(`${at}.requires`))) errors.push({ path: `${at}.requires`, message: "a gate needs at least one requirement" });
        }
        gates.push({ id: gid, name: gname, requires });
      });
  }

  const requiredApprovals = roles(pick(input, "requiredApprovals"), "requiredApprovals", errors);

  // policy preset
  const preset: PresetEntry[] = [];
  const rawPreset = input.preset ?? input.policies;
  if (rawPreset !== undefined) {
    if (!Array.isArray(rawPreset)) errors.push({ path: "preset", message: "must be a list of policies" });
    else
      rawPreset.forEach((e, i) => {
        const at = `preset[${i}]`;
        if (!isObj(e)) return errors.push({ path: at, message: "must be an object with key and mode" });
        const key = str(e.key);
        const pol = POLICY_BY_KEY.get(key);
        if (!pol) return errors.push({ path: `${at}.key`, message: `"${key}" isn't a policy. Use one of: ${[...POLICY_BY_KEY.keys()].join(", ")}` });
        const mode = str(e.mode);
        if (!["block", "warn", "off"].includes(mode)) errors.push({ path: `${at}.mode`, message: "must be block, warn or off" });
        const params: Record<string, number> = {};
        if (e.params !== undefined) {
          if (!isObj(e.params)) errors.push({ path: `${at}.params`, message: "must be an object" });
          else
            for (const [k, v] of Object.entries(e.params)) {
              const spec = pol.params.find((p) => p.key === k);
              if (!spec) errors.push({ path: `${at}.params.${k}`, message: `${pol.name} has no setting "${k}"` });
              else if (typeof v !== "number" || v < spec.min || v > spec.max) errors.push({ path: `${at}.params.${k}`, message: `must be a number from ${spec.min} to ${spec.max}` });
              else params[k] = v;
            }
        }
        preset.push({ key, mode: mode as PresetEntry["mode"], ...(Object.keys(params).length ? { params } : {}) });
      });
  }

  if (errors.length) return { ok: false, def: null, errors };
  return { ok: true, errors: [], def: { id, name, short, summary, practices, ...(gates.length ? { gates } : {}), ...(requiredApprovals.length ? { requiredApprovals } : {}), ...(preset.length ? { preset } : {}) } };
}

/** Parse YAML or JSON text (JSON is valid YAML), then validate. */
export function parseDefinitionText(text: string, opts: { custom?: boolean } = {}): Validation {
  if (!text.trim()) return { ok: false, def: null, errors: [{ path: "", message: "Paste or upload a methodology in YAML or JSON" }] };
  if (text.length > 100_000) return { ok: false, def: null, errors: [{ path: "", message: "That file is too large (100 KB at most)" }] };
  let data: unknown;
  try {
    data = parseYaml(text, { maxAliasCount: 50 });
  } catch (e) {
    const err = e as { message?: string; linePos?: { line: number; col: number }[] };
    const at = err.linePos?.[0];
    return { ok: false, def: null, errors: [{ path: at ? `line ${at.line}, column ${at.col}` : "", message: `Couldn't read it as YAML or JSON: ${(err.message ?? "syntax error").split("\n")[0]}` }] };
  }
  return validateDefinition(data, opts);
}

export const toYaml = (def: MethodologyDef) => stringifyYaml(def, { lineWidth: 0 });
export const toJson = (def: MethodologyDef) => JSON.stringify(def, null, 2);

/** JSON Schema for editors (VS Code YAML/JSON) authoring methodology files. */
export function definitionJsonSchema(): Record<string, unknown> {
  const paramSchema = (p: ParamSpec): Record<string, unknown> => {
    switch (p.type) {
      case "boolean":
        return { type: "boolean", description: p.label };
      case "ratio":
        return { type: "number", minimum: 0, maximum: 1, description: p.label };
      case "weekdays":
        return { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: `${p.label} (0 = Sunday)` };
      case "metric":
        return { enum: METRICS.map((m) => m.id), description: p.label };
      case "environment":
        return { enum: [...ENVIRONMENTS], description: p.label };
      case "role":
        return { enum: [...APPROVAL_ROLES], description: p.label };
      default:
        return { type: "number", ...(p.min !== undefined ? { minimum: p.min } : {}), ...(p.max !== undefined ? { maximum: p.max } : {}), description: p.label };
    }
  };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Release Steward methodology",
    type: "object",
    required: ["id", "name", "practices"],
    properties: {
      id: { type: "string", pattern: SLUG.source },
      name: { type: "string", minLength: 2, maxLength: LIMITS.name },
      short: { type: "string", maxLength: LIMITS.short },
      summary: { type: "string", maxLength: LIMITS.summary },
      practices: {
        type: "array",
        minItems: 1,
        maxItems: LIMITS.practices,
        items: {
          oneOf: BLOCKS.map((b) => ({
            type: "object",
            description: `${b.label}: ${b.description}`,
            required: ["id", "use"],
            properties: { id: { type: "string" }, use: { const: b.id }, name: { type: "string" }, why: { type: "string" }, weight: { type: "number", minimum: 0.1, maximum: 10 }, params: { type: "object", additionalProperties: false, properties: Object.fromEntries(b.params.map((p) => [p.key, paramSchema(p)])) } },
          })),
        },
      },
      gates: {
        type: "array",
        maxItems: LIMITS.gates,
        items: {
          type: "object",
          required: ["id", "name", "requires"],
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            requires: { type: "object", additionalProperties: false, properties: { approvals: { type: "array", items: { enum: [...APPROVAL_ROLES] } }, environment: { enum: [...ENVIRONMENTS] }, practices: { type: "array", items: { type: "string" } }, traced: { type: "number", minimum: 0, maximum: 1 }, pipeline: { type: "boolean" } } },
          },
        },
      },
      requiredApprovals: { type: "array", items: { enum: [...APPROVAL_ROLES] } },
      preset: { type: "array", items: { type: "object", required: ["key", "mode"], properties: { key: { enum: [...POLICY_BY_KEY.keys()] }, mode: { enum: ["block", "warn", "off"] }, params: { type: "object" } } } },
    },
  };
}
