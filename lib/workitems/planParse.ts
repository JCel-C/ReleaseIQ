/**
 * Sprints, fix versions and iterations as the trackers return them, normalised into one shape.
 * Pure: the current date is passed in.
 *
 *   Jira fix version   { id, name, released, archived, startDate, releaseDate }
 *   Jira sprint        Cloud: { id, name, state: future|active|closed, startDate, endDate }
 *                      Data Center (older): "com.atlassian.greenhopper.service.sprint.Sprint@1a2b[id=37,state=ACTIVE,name=Sprint 12,startDate=…,endDate=…]"
 *   Azure iteration    System.IterationPath "Payments\Sprint 12", dates from the project's iteration nodes
 */

export type PlanKind = "version" | "sprint" | "iteration";
export type PlanState = "future" | "active" | "closed";

export interface PlanInfo {
  planKey: string; // version:10010 | sprint:37 | iteration:Payments\Sprint 12
  kind: PlanKind;
  name: string;
  project: string | null;
  state: PlanState;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null;
  url: string | null;
}

const MAX_NAME = 200;
const day = (v: unknown): string | null => {
  if (typeof v !== "string" || !v || v === "<null>") return null;
  const m = v.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};
const name = (v: unknown, fallback: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_NAME) : fallback);

/** State from dates when the tracker doesn't say: before the start → future, after the end → closed. */
export function stateFromDates(start: string | null, end: string | null, today: string): PlanState {
  if (start && today < start) return "future";
  if (end && today > end) return "closed";
  return "active";
}

/** A Jira fix version. Unreleased versions are active (future when their start date is still ahead). */
export function jiraVersionPlan(v: unknown, project: string | null, baseUrl: string, today: string): PlanInfo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { id?: unknown; name?: unknown; released?: unknown; archived?: unknown; startDate?: unknown; releaseDate?: unknown; projectId?: unknown };
  const id = typeof o.id === "string" || typeof o.id === "number" ? String(o.id) : null;
  if (!id || !/^\d{1,12}$/.test(id)) return null;
  const startDate = day(o.startDate);
  const endDate = day(o.releaseDate);
  const state: PlanState = o.released === true || o.archived === true ? "closed" : startDate && today < startDate ? "future" : "active";
  return { planKey: `version:${id}`, kind: "version", name: name(o.name, `Version ${id}`), project, state, startDate, endDate, url: project ? `${baseUrl}/projects/${encodeURIComponent(project)}/versions/${id}` : null };
}

const SPRINT_STATES: Record<string, PlanState> = { future: "future", active: "active", closed: "closed" };

/** A Jira sprint, from Cloud's object form or Data Center's string form. */
export function jiraSprintPlan(v: unknown, project: string | null, today: string): PlanInfo | null {
  let o: Record<string, unknown> | null = null;
  if (typeof v === "string") {
    // Bounded, linear parse of "…[id=37,rapidViewId=4,state=ACTIVE,name=Sprint 12,startDate=…,endDate=…,…]".
    const open = v.indexOf("[");
    const close = v.lastIndexOf("]");
    if (open < 0 || close <= open || close - open > 2000) return null;
    o = {};
    const body = v.slice(open + 1, close);
    // Split on ",key=" boundaries so names containing commas survive.
    const parts = body.split(/,(?=[A-Za-z]{2,20}=)/);
    for (const p of parts) {
      const eq = p.indexOf("=");
      if (eq > 0) o[p.slice(0, eq)] = p.slice(eq + 1);
    }
  } else if (v && typeof v === "object") {
    o = v as Record<string, unknown>;
  }
  if (!o) return null;
  const id = typeof o.id === "string" || typeof o.id === "number" ? String(o.id) : null;
  if (!id || !/^\d{1,12}$/.test(id)) return null;
  const startDate = day(o.startDate);
  const endDate = day(o.endDate);
  const raw = typeof o.state === "string" ? o.state.toLowerCase() : "";
  return { planKey: `sprint:${id}`, kind: "sprint", name: name(o.name, `Sprint ${id}`), project, state: SPRINT_STATES[raw] ?? stateFromDates(startDate, endDate, today), startDate, endDate, url: null };
}

export interface IterationDates {
  startDate: string | null;
  endDate: string | null;
}

/**
 * Iteration nodes from GET {project}/_apis/wit/classificationnodes/Iterations?$depth=…, flattened to
 * IterationPath → dates. Node paths look like "\Payments\Iteration\Sprint 12"; work items say "Payments\Sprint 12".
 */
export function flattenIterations(root: unknown, max = 500): Map<string, IterationDates> {
  const out = new Map<string, IterationDates>();
  const walk = (n: unknown, depth: number) => {
    if (!n || typeof n !== "object" || depth > 12 || out.size >= max) return;
    const o = n as { path?: unknown; attributes?: { startDate?: unknown; finishDate?: unknown }; children?: unknown };
    if (typeof o.path === "string") {
      const segs = o.path.split("\\").filter(Boolean);
      if (segs.length >= 3 && segs[1].toLowerCase() === "iteration") segs.splice(1, 1);
      else if (segs.length === 2 && segs[1].toLowerCase() === "iteration") segs.splice(1, 1);
      out.set(segs.join("\\"), { startDate: day(o.attributes?.startDate), endDate: day(o.attributes?.finishDate) });
    }
    if (Array.isArray(o.children)) for (const c of o.children) walk(c, depth + 1);
  };
  walk(root, 0);
  return out;
}

/** An Azure DevOps iteration path as a plan. The project root itself ("Payments") isn't a sprint. */
export function azureIterationPlan(path: unknown, dates: IterationDates | undefined, baseUrl: string, today: string): PlanInfo | null {
  if (typeof path !== "string" || !path.includes("\\") || path.length > 400) return null;
  const segs = path.split("\\").filter(Boolean);
  if (segs.length < 2) return null;
  const project = segs[0];
  const startDate = dates?.startDate ?? null;
  const endDate = dates?.endDate ?? null;
  return {
    planKey: `iteration:${segs.join("\\")}`,
    kind: "iteration",
    name: segs.slice(1).join(" / ").slice(0, MAX_NAME),
    project,
    state: stateFromDates(startDate, endDate, today),
    startDate,
    endDate,
    url: `${baseUrl}/${encodeURIComponent(project)}/_sprints`,
  };
}

/** WIQL string literal: single quotes doubled. */
export const wiqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;

export const PLAN_KIND_LABEL: Record<PlanKind, string> = { version: "Fix version", sprint: "Sprint", iteration: "Iteration" };
