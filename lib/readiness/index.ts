import type { DatabaseSync } from "node:sqlite";
import { getPolicySettings, governanceFor, listSubjects, type Subject } from "../governance/store";
import type { RepoScope } from "../live/views";
import {
  ConnectorError,
  call,
  connectorRows,
  fetchAzureIds,
  httpError,
  iterationDates,
  jiraApi,
  jiraFields,
  jiraItem,
  jiraProjectsOf,
  rowOf,
  savePlans,
  sprintField,
  storeItems,
  trackerName,
  type FetchedItem,
  type Row,
} from "../workitems/connectors";
import { azureIterationPlan, jiraVersionPlan, wiqlString, type PlanKind, type PlanState } from "../workitems/planParse";
import { refsIn, type TrackerKind, type WorkLevel } from "../workitems/refs";
import { assessReadiness } from "./compute";
import type { ChangeLink, GateStatus, PlanItem, PlanSummary, Readiness } from "./types";

export type { Readiness, PlanSummary } from "./types";

/**
 * Release readiness per sprint, fix version (Jira) or iteration (Azure DevOps): which work items are in
 * it, which pull requests and releases carry them (a reference to an item, or to any of its sub-items),
 * and what the gates, approvals, risk and tests of those changes say. Reads the local cache; listing a
 * plan's items from the tracker happens in refreshPlan (the Refresh button, and after syncs).
 */

const MAX_MEMBERS = 300;
const MAX_PULLS = 3000;
const PULL_WINDOW_DAYS = 365;
const MAX_DEPTH = 6;
const CLOSED_SHOWN = 8;

interface PlanRow {
  connector_id: number;
  kind: TrackerKind;
  plan_key: string;
  plan_kind: PlanKind;
  name: string;
  project: string | null;
  state: PlanState;
  start_date: string | null;
  end_date: string | null;
  url: string | null;
  members_fetched_at: string | null;
  items: number;
}

const toSummary = (p: PlanRow): PlanSummary => ({
  id: `${p.kind}:${p.plan_key}`,
  tracker: p.kind,
  kind: p.plan_kind,
  name: p.name,
  project: p.project,
  state: p.state,
  startDate: p.start_date,
  endDate: p.end_date,
  url: p.url,
  items: p.items,
  membersFetchedAt: p.members_fetched_at,
});

const PLAN_SELECT = `SELECT c.id AS connector_id, c.kind, p.plan_key, p.kind AS plan_kind, p.name, p.project, p.state, p.start_date, p.end_date, p.url, p.members_fetched_at,
  (SELECT COUNT(*) FROM work_item_plan_members m WHERE m.connector_id = p.connector_id AND m.plan_key = p.plan_key) AS items
  FROM work_item_plans p JOIN work_item_connectors c ON c.id = p.connector_id WHERE c.user_id = ?`;

/** Active plans first (soonest end first), then upcoming, then the most recently closed. */
export function listPlans(db: DatabaseSync, userId: number): PlanSummary[] {
  const all = db.prepare(PLAN_SELECT).all(userId) as unknown as PlanRow[];
  const byEnd = (a: PlanRow, b: PlanRow) => (a.end_date ?? "9999").localeCompare(b.end_date ?? "9999") || a.name.localeCompare(b.name, undefined, { numeric: true });
  const active = all.filter((p) => p.state === "active").sort(byEnd);
  const future = all.filter((p) => p.state === "future").sort(byEnd);
  const closed = all.filter((p) => p.state === "closed").sort((a, b) => -byEnd(a, b)).slice(0, CLOSED_SHOWN);
  return [...active, ...future, ...closed].map(toSummary);
}

/** "jira:version:10010" → tracker + plan key, or null when it isn't one of ours. */
export function parsePlanId(id: unknown): { tracker: TrackerKind; planKey: string } | null {
  if (typeof id !== "string" || id.length > 500) return null;
  const m = id.match(/^(jira|azure):((?:version|sprint|iteration):[\s\S]+)$/);
  return m ? { tracker: m[1] as TrackerKind, planKey: m[2] } : null;
}

function planRow(db: DatabaseSync, userId: number, id: string): PlanRow | null {
  const p = parsePlanId(id);
  if (!p) return null;
  return (db.prepare(`${PLAN_SELECT} AND c.kind = ? AND p.plan_key = ?`).get(userId, p.tracker, p.planKey) as unknown as PlanRow | undefined) ?? null;
}

// ------------------------------------------------------------------ linking items to changes

const gateKey = (s: Pick<Subject, "type" | "repositoryId" | "ref">) => `${s.type}:${s.repositoryId}:${s.ref}`;

function changeIndex(db: DatabaseSync, userId: number, scope: RepoScope | undefined) {
  const subjects = listSubjects(db, userId, { includeClosed: true, repos: scope });
  const prSubject = new Map<string, Subject>();
  const releaseOf = new Map<string, Subject>(); // "repo:pull" → first release that shipped it
  for (const s of subjects) {
    if (s.type === "pr") prSubject.set(`${s.repositoryId}:${s.ref}`, s);
    else
      for (const n of s.assessment.attributed?.pulls ?? []) {
        const k = `${s.repositoryId}:${n}`;
        const prev = releaseOf.get(k);
        if (!prev || s.at < prev.at) releaseOf.set(k, s);
      }
  }
  const settings = getPolicySettings(db, userId);
  const gates = new Map<string, { gate: GateStatus; pending: number }>();
  const gateOf = (s: Subject) => {
    if (!s.open) return null;
    const k = gateKey(s);
    if (!gates.has(k)) {
      const g = governanceFor(db, userId, s, settings);
      gates.set(k, { gate: g.gate.status, pending: g.current.filter((a) => a.status === "pending").length });
    }
    return gates.get(k)!;
  };
  const link = (s: Subject, state: ChangeLink["state"], title: string, release: ChangeLink["release"] = null): ChangeLink => {
    const g = gateOf(s);
    const a = s.assessment;
    return {
      type: s.type,
      label: s.label,
      title,
      repository: s.repository,
      href: s.href,
      state,
      riskScore: a.risk?.score ?? null,
      riskLevel: a.risk?.level ?? null,
      decision: a.recommendation?.decision ?? null,
      gate: g?.gate ?? null,
      pendingApprovals: g?.pending ?? 0,
      testsFailed: a.signals?.testResults ? a.signals.testResults.failed : null,
      release,
    };
  };
  const releaseLink = (s: Subject) => link(s, "released", s.label);
  return { subjects, prSubject, releaseOf, link, releaseLink };
}

interface PullRow {
  repository_id: number;
  number: number;
  title: string;
  body: string | null;
  head_ref: string | null;
  state: string;
  merged: number;
  html_url: string;
  full_name: string;
}

/** Items in the plan with the changes that carry them (directly or through a sub-item). */
function planItems(db: DatabaseSync, userId: number, plan: PlanRow, scope: RepoScope | undefined, now: Date) {
  const members = db
    .prepare(
      `SELECT w.key, w.type, w.level, w.title, w.status, w.status_category, w.url FROM work_item_plan_members m JOIN work_items w ON w.connector_id = m.connector_id AND w.key = m.item_key
       WHERE m.connector_id = ? AND m.plan_key = ? AND w.missing = 0 LIMIT ?`,
    )
    .all(plan.connector_id, plan.plan_key, MAX_MEMBERS) as unknown as { key: string; type: string; level: WorkLevel; title: string; status: string; status_category: PlanItem["statusCategory"]; url: string }[];
  const memberKeys = new Set(members.map((m) => m.key));
  const parentOf = new Map((db.prepare(`SELECT key, parent_key FROM work_items WHERE connector_id = ? AND parent_key IS NOT NULL`).all(plan.connector_id) as unknown as { key: string; parent_key: string }[]).map((r) => [r.key, r.parent_key]));

  const idx = changeIndex(db, userId, scope);
  const since = new Date(now.getTime() - PULL_WINDOW_DAYS * 86_400_000).toISOString();
  const inScope = scope ? ` AND p.repository_id IN (${scope.map(() => "?").join(",") || "NULL"})` : "";
  const pulls = db
    .prepare(
      `SELECT p.repository_id, p.number, p.title, p.body, p.head_ref, p.state, p.merged, p.html_url, r.full_name FROM pull_requests p JOIN repositories r ON r.id = p.repository_id
       WHERE r.user_id = ? AND p.updated_at >= ?${inScope} ORDER BY p.updated_at DESC LIMIT ?`,
    )
    .all(userId, since, ...(scope ?? []), MAX_PULLS) as unknown as PullRow[];

  const opts = { jiraProjects: jiraProjectsOf(db, userId) };
  const changesFor = new Map<string, ChangeLink[]>();
  const releaseLinks = new Map<string, ChangeLink>();
  for (const p of pulls) {
    if (p.state !== "open" && !p.merged) continue; // closed without merging: carries nothing
    const hits = new Set<string>();
    for (const ref of refsIn([p.title, p.body, p.head_ref], opts)) {
      if (ref.kind !== plan.kind) continue;
      let k: string | undefined = ref.key;
      for (let d = 0; k && d <= MAX_DEPTH; d++, k = parentOf.get(k)) if (memberKeys.has(k)) hits.add(k);
    }
    if (!hits.size) continue;
    const s = idx.prSubject.get(`${p.repository_id}:${p.number}`);
    const rel = p.merged ? idx.releaseOf.get(`${p.repository_id}:${p.number}`) : undefined;
    if (rel && !releaseLinks.has(rel.href)) releaseLinks.set(rel.href, idx.releaseLink(rel));
    const state: ChangeLink["state"] = p.state === "open" ? "open" : rel ? "released" : "merged";
    const release = rel ? { label: rel.label, href: rel.href } : null;
    const link: ChangeLink = s
      ? { ...idx.link(s, state, p.title, release), href: s.open ? s.href : p.html_url }
      : { type: "pr", label: `PR #${p.number}`, title: p.title, repository: p.full_name, href: p.html_url, state, riskScore: null, riskLevel: null, decision: null, gate: null, pendingApprovals: 0, testsFailed: null, release };
    for (const k of hits) {
      const list = changesFor.get(k) ?? [];
      list.push(link);
      changesFor.set(k, list);
    }
  }
  // A release named like the fix version ("v2.4.0" for version "2.4.0") belongs with it too.
  if (plan.plan_kind === "version") {
    const norm = (s: string) => s.trim().toLowerCase().replace(/^v(?=\d)/, "");
    for (const s of idx.subjects) if (s.type === "release" && norm(s.label) === norm(plan.name) && !releaseLinks.has(s.href)) releaseLinks.set(s.href, idx.releaseLink(s));
  }

  const label = (k: string) => (plan.kind === "azure" ? `AB#${k}` : k);
  const items: PlanItem[] = members
    .map((m) => ({ key: m.key, label: label(m.key), title: m.title, type: m.type, level: m.level, status: m.status, statusCategory: m.status_category, url: m.url, changes: changesFor.get(m.key) ?? [] }))
    .sort((a, b) => ["todo", "doing", "done"].indexOf(a.statusCategory) - ["todo", "doing", "done"].indexOf(b.statusCategory) || a.key.localeCompare(b.key, undefined, { numeric: true }));
  return { items, releases: [...releaseLinks.values()] };
}

/** Readiness of one plan for this workspace, or null when the plan isn't one of its own. */
export function readinessFor(db: DatabaseSync, userId: number, planId: string, opts: { scope?: RepoScope; now?: Date } = {}): Readiness | null {
  const plan = planRow(db, userId, planId);
  if (!plan) return null;
  const now = opts.now ?? new Date();
  const { items, releases } = planItems(db, userId, plan, opts.scope, now);
  return assessReadiness({ plan: toSummary(plan), items, releases, today: now.toISOString().slice(0, 10) });
}

// ------------------------------------------------------------------ fetching from the trackers

/** List every item in a plan from the tracker and replace the plan's members. */
export async function refreshPlan(db: DatabaseSync, userId: number, planId: string): Promise<{ items: number }> {
  const plan = planRow(db, userId, planId);
  if (!plan) throw new ConnectorError("Sprint or version not found", 404);
  const r = rowOf(db, userId, plan.kind);
  if (!r) throw new ConnectorError(`${trackerName(plan.kind)} isn't connected`, 404);
  const fetched = r.kind === "jira" ? await jiraMembers(r, plan) : await azureMembers(r, plan);
  db.exec("BEGIN");
  try {
    storeItems(db, r, fetched);
    const keep = new Set(fetched.map((f) => f.key));
    const current = db.prepare(`SELECT item_key FROM work_item_plan_members WHERE connector_id = ? AND plan_key = ?`).all(r.id, plan.plan_key) as unknown as { item_key: string }[];
    const del = db.prepare(`DELETE FROM work_item_plan_members WHERE connector_id = ? AND plan_key = ? AND item_key = ?`);
    for (const c of current) if (!keep.has(c.item_key)) del.run(r.id, plan.plan_key, c.item_key);
    const ins = db.prepare(`INSERT OR IGNORE INTO work_item_plan_members (connector_id, plan_key, item_key) VALUES (?, ?, ?)`);
    for (const k of keep) ins.run(r.id, plan.plan_key, k);
    db.prepare(`UPDATE work_item_plans SET members_fetched_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE connector_id = ? AND plan_key = ?`).run(r.id, plan.plan_key);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { items: fetched.length };
}

async function jiraMembers(r: Row, plan: PlanRow): Promise<FetchedItem[]> {
  const id = plan.plan_key.split(":")[1];
  if (!/^\d{1,12}$/.test(id)) throw new ConnectorError("Unknown Jira plan");
  const sprint = await sprintField(r);
  if (plan.plan_kind === "sprint" && !sprint) throw new ConnectorError("This Jira site has no sprint field (Jira Software isn't enabled)");
  const jql = encodeURIComponent(`${plan.plan_kind === "version" ? "fixVersion" : "sprint"} = ${id} ORDER BY key`);
  const fields = jiraFields(sprint);
  const out: FetchedItem[] = [];
  if (jiraApi(r) === 3) {
    // Jira Cloud: the enhanced search endpoint pages with nextPageToken.
    let token: string | null = null;
    do {
      const res = await call(r, `/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=100${token ? `&nextPageToken=${encodeURIComponent(token)}` : ""}`);
      if (res.status !== 200) throw new ConnectorError(httpError("jira", res.status), 502);
      const b = res.body as { issues?: { key: string }[]; nextPageToken?: string; isLast?: boolean };
      for (const i of b.issues ?? []) out.push(jiraItem(r, i, sprint));
      token = !b.isLast && b.nextPageToken ? b.nextPageToken : null;
    } while (token && out.length < MAX_MEMBERS);
  } else {
    for (let startAt = 0; out.length < MAX_MEMBERS; startAt += 100) {
      const res = await call(r, `/rest/api/2/search?jql=${jql}&fields=${fields}&maxResults=100&startAt=${startAt}`);
      if (res.status !== 200) throw new ConnectorError(httpError("jira", res.status), 502);
      const b = res.body as { issues?: { key: string }[]; total?: number };
      for (const i of b.issues ?? []) out.push(jiraItem(r, i, sprint));
      if (!b.issues?.length || startAt + 100 >= (b.total ?? 0)) break;
    }
  }
  return out.slice(0, MAX_MEMBERS);
}

async function azureMembers(r: Row, plan: PlanRow): Promise<FetchedItem[]> {
  const path = plan.plan_key.slice("iteration:".length);
  const project = plan.project ?? path.split("\\")[0];
  const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = ${wiqlString(project)} AND [System.IterationPath] = ${wiqlString(path)} AND [System.State] <> 'Removed' ORDER BY [System.Id]`;
  const res = await call(r, `/${encodeURIComponent(project)}/_apis/wit/wiql?$top=${MAX_MEMBERS}&api-version=7.1`, { method: "POST", body: { query } });
  if (res.status !== 200) throw new ConnectorError(httpError("azure", res.status), 502);
  const ids = ((res.body as { workItems?: { id: number }[] }).workItems ?? []).map((w) => String(w.id)).filter((k) => /^\d{1,9}$/.test(k)).slice(0, MAX_MEMBERS);
  if (!ids.length) return [];
  return (await fetchAzureIds(r, ids)).items;
}

/**
 * Learn the plans worth showing: every Jira project's versions (the connector's projects, or the ones
 * seen in referenced items) and every Azure DevOps project's dated iterations. Never throws.
 */
export async function discoverPlans(db: DatabaseSync, userId: number, now = new Date()): Promise<{ plans: number; errors: string[] }> {
  const today = now.toISOString().slice(0, 10);
  const recent = new Date(now.getTime() - 60 * 86_400_000).toISOString().slice(0, 10);
  let plans = 0;
  const errors: string[] = [];
  for (const r of connectorRows(db, userId)) {
    try {
      if (r.kind === "jira") {
        const configured = jiraProjectsOf(db, userId);
        const seen = (db.prepare(`SELECT DISTINCT substr(key, 1, instr(key, '-') - 1) AS p FROM work_items WHERE connector_id = ? AND missing = 0 AND instr(key, '-') > 0 LIMIT 20`).all(r.id) as unknown as { p: string }[]).map((x) => x.p);
        for (const project of [...new Set([...configured, ...seen])].filter((p) => /^[A-Z][A-Z0-9_]{1,9}$/.test(p)).slice(0, 10)) {
          const res = await call(r, `/rest/api/${jiraApi(r)}/project/${encodeURIComponent(project)}/versions`);
          if (res.status === 404 || res.status === 403) continue;
          if (res.status !== 200) throw new ConnectorError(httpError("jira", res.status), 502);
          const found = (Array.isArray(res.body) ? res.body : []).map((v) => jiraVersionPlan(v, project, r.base_url, today)).filter((p): p is NonNullable<typeof p> => !!p && (p.state !== "closed" || (p.endDate ?? "") >= recent));
          savePlans(db, r.id, found.slice(0, 50));
          plans += Math.min(found.length, 50);
        }
      } else {
        const projects = (db.prepare(`SELECT DISTINCT project FROM work_item_plans WHERE connector_id = ? AND kind = 'iteration' AND project IS NOT NULL LIMIT 10`).all(r.id) as unknown as { project: string }[]).map((x) => x.project);
        for (const project of projects) {
          const dates = await iterationDates(r, project);
          const found = [...dates.entries()]
            .filter(([, d]) => d.startDate && d.endDate && d.endDate >= recent)
            .map(([path, d]) => azureIterationPlan(path, d, r.base_url, today))
            .filter((p): p is NonNullable<typeof p> => !!p)
            .slice(0, 50);
          savePlans(db, r.id, found);
          plans += found.length;
        }
      }
    } catch (e) {
      errors.push(`${trackerName(r.kind)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { plans, errors };
}

const g = globalThis as unknown as { __riqPlanDiscovery?: Map<number, number> };
const discovered = (g.__riqPlanDiscovery ??= new Map());

/** After a sync: learn plans at most every 6 hours per workspace, then refresh the active ones. Never throws. */
export async function afterSync(db: DatabaseSync, userId: number, now = new Date()): Promise<void> {
  try {
    if ((discovered.get(userId) ?? 0) < now.getTime() - 6 * 3600_000) {
      discovered.set(userId, now.getTime());
      await discoverPlans(db, userId, now);
    }
    await refreshActivePlans(db, userId, now);
  } catch {
    // readiness is a view; a tracker problem never fails a sync
  }
}

/** Forget when plans were last discovered (tests). */
export const resetPlanDiscovery = () => discovered.clear();

/** After a sync: refresh the active plans' members (at most every 30 minutes each). Never throws. */
export async function refreshActivePlans(db: DatabaseSync, userId: number, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
  let n = 0;
  for (const p of listPlans(db, userId).filter((x) => x.state === "active" && (!x.membersFetchedAt || x.membersFetchedAt < cutoff)).slice(0, 5)) {
    try {
      await refreshPlan(db, userId, p.id);
      n++;
    } catch {
      // the next sync tries again; the tracker's error is shown on the Connectors page
    }
  }
  return n;
}
