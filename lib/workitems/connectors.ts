import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { decrypt, encrypt } from "../server/crypto";
import { azureIterationPlan, flattenIterations, jiraSprintPlan, jiraVersionPlan, type IterationDates, type PlanInfo, type PlanKind } from "./planParse";
import { levelOf, type TrackerKind, type WorkItemRef, type WorkLevel } from "./refs";

/**
 * Jira and Azure DevOps connectors: settings (secrets encrypted with SESSION_SECRET, never returned),
 * a connection test, and a cache of work items with their parent chain (task → story → feature → epic).
 *
 *   Jira Cloud         base URL https://acme.atlassian.net, account email + API token (Basic auth, REST v3)
 *   Jira Data Center   base URL of your Jira, personal access token, no email (Bearer auth, REST v2)
 *   Azure DevOps       organisation URL https://dev.azure.com/acme, personal access token with Work Items (Read)
 */

export interface ConnectorView {
  id: number;
  kind: TrackerKind;
  baseUrl: string;
  username: string | null;
  projects: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  items: number;
}

export interface WorkItem {
  kind: TrackerKind;
  key: string;
  type: string;
  level: WorkLevel;
  title: string;
  status: string;
  statusCategory: "todo" | "doing" | "done";
  parentKey: string | null;
  url: string;
  missing: boolean;
}

export class ConnectorError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface Row {
  id: number;
  user_id: number;
  kind: TrackerKind;
  base_url: string;
  username: string | null;
  secret_enc: string;
  projects: string;
  last_sync_at: string | null;
  last_error: string | null;
}

const KINDS: TrackerKind[] = ["jira", "azure"];
const NAME: Record<TrackerKind, string> = { jira: "Jira", azure: "Azure DevOps" };
const FRESH_MS = 10 * 60_000;
const MAX_FETCH = 150;
const MAX_DEPTH = 4;

const parseProjects = (s: string): string[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export const rowOf = (db: DatabaseSync, userId: number, kind: TrackerKind) => db.prepare(`SELECT * FROM work_item_connectors WHERE user_id = ? AND kind = ?`).get(userId, kind) as unknown as Row | undefined;
export const connectorRows = (db: DatabaseSync, userId: number) => db.prepare(`SELECT * FROM work_item_connectors WHERE user_id = ? ORDER BY kind`).all(userId) as unknown as Row[];

export function listConnectors(db: DatabaseSync, userId: number): ConnectorView[] {
  return connectorRows(db, userId).map((r) => ({
    id: r.id,
    kind: r.kind,
    baseUrl: r.base_url,
    username: r.username,
    projects: parseProjects(r.projects),
    lastSyncAt: r.last_sync_at,
    lastError: r.last_error,
    items: (db.prepare(`SELECT COUNT(*) AS n FROM work_items WHERE connector_id = ? AND missing = 0`).get(r.id) as unknown as { n: number }).n,
  }));
}

export function jiraProjectsOf(db: DatabaseSync, userId: number): string[] {
  const r = rowOf(db, userId, "jira");
  return r ? parseProjects(r.projects) : [];
}

function normalizeUrl(kind: TrackerKind, raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) throw new ConnectorError(`Enter the ${kind === "jira" ? "Jira site" : "Azure DevOps organisation"} URL`);
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new ConnectorError("That isn't a valid URL");
  }
  if (u.protocol !== "https:") throw new ConnectorError("Use an https:// URL");
  if (kind === "azure" && u.hostname === "dev.azure.com" && u.pathname.split("/").filter(Boolean).length < 1) throw new ConnectorError("Include your organisation: https://dev.azure.com/your-org");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

export function saveConnector(db: DatabaseSync, userId: number, actor: string, input: Record<string, unknown>): ConnectorView {
  const kind = input.kind as TrackerKind;
  if (!KINDS.includes(kind)) throw new ConnectorError("kind must be jira or azure");
  const existing = rowOf(db, userId, kind);
  const baseUrl = normalizeUrl(kind, input.baseUrl);
  const username = kind === "jira" && typeof input.username === "string" && input.username.trim() ? input.username.trim().slice(0, 200) : null;
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!token && !existing) throw new ConnectorError(kind === "jira" ? "Enter an API token (Jira Cloud) or personal access token (Data Center)" : "Enter a personal access token");
  const projects = Array.isArray(input.projects) ? [...new Set(input.projects.filter((p): p is string => typeof p === "string").map((p) => p.trim().toUpperCase()).filter((p) => /^[A-Z][A-Z0-9_]{1,9}$/.test(p)))] : existing ? parseProjects(existing.projects) : [];
  const secret = token ? encrypt(token) : existing!.secret_enc;
  db.prepare(
    `INSERT INTO work_item_connectors (user_id, kind, base_url, username, secret_enc, projects, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, kind) DO UPDATE SET base_url = excluded.base_url, username = excluded.username, secret_enc = excluded.secret_enc, projects = excluded.projects, last_error = NULL`,
  ).run(userId, kind, baseUrl, username, secret, JSON.stringify(projects), actor);
  if (existing && existing.base_url !== baseUrl) db.prepare(`DELETE FROM work_items WHERE connector_id = ?`).run(existing.id); // different tracker: old cache is meaningless
  audit(db, { userId, actor, action: existing ? "connector.updated" : "connector.added", subject: NAME[kind], summary: `${existing ? "Updated" : "Connected"} ${NAME[kind]} (${baseUrl})${token && existing ? ", new token" : ""}`, details: { kind, baseUrl, username, projects, tokenChanged: Boolean(token) } });
  publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: `${NAME[kind]} connected` });
  return listConnectors(db, userId).find((c) => c.kind === kind)!;
}

export function removeConnector(db: DatabaseSync, userId: number, actor: string, kind: TrackerKind): void {
  const r = rowOf(db, userId, kind);
  if (!r) throw new ConnectorError("Connector not found", 404);
  db.prepare(`DELETE FROM work_item_connectors WHERE id = ?`).run(r.id);
  audit(db, { userId, actor, action: "connector.removed", subject: NAME[kind], summary: `Disconnected ${NAME[kind]} (${r.base_url})`, details: { kind, baseUrl: r.base_url } });
  publish({ userId, repositoryId: 0, repository: "", type: "governance.changed", title: `${NAME[kind]} disconnected` });
}

// ------------------------------------------------------------------ HTTP

const authHeader = (r: Row) => {
  const secret = decrypt(r.secret_enc);
  if (r.kind === "azure") return `Basic ${Buffer.from(`:${secret}`).toString("base64")}`;
  return r.username ? `Basic ${Buffer.from(`${r.username}:${secret}`).toString("base64")}` : `Bearer ${secret}`;
};

export async function call(r: Row, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { Authorization: authHeader(r), Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${r.base_url}${path}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(15_000) });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text.slice(0, 200);
  }
  return { status: res.status, body };
}

export const httpError = (kind: TrackerKind, status: number) =>
  status === 401 ? `${NAME[kind]} rejected the credentials (401). Check the ${kind === "jira" ? "email and API token" : "personal access token"}.`
  : status === 403 ? `${NAME[kind]} refused access (403). The token needs permission to read work items.`
  : status === 404 ? `Not found (404). Check the ${kind === "jira" ? "Jira site" : "organisation"} URL.`
  : `${NAME[kind]} returned HTTP ${status}.`;

/** Check the URL and credentials with a cheap, read-only call. */
export async function testConnector(db: DatabaseSync, userId: number, kind: TrackerKind): Promise<{ ok: boolean; detail: string }> {
  const r = rowOf(db, userId, kind);
  if (!r) throw new ConnectorError("Connector not found", 404);
  try {
    if (kind === "jira") {
      const res = await call(r, `/rest/api/${r.username ? 3 : 2}/myself`);
      if (res.status !== 200) return fail(db, r, httpError(kind, res.status));
      const me = res.body as { displayName?: string; emailAddress?: string };
      return ok(db, r, `Connected as ${me.displayName ?? me.emailAddress ?? "your Jira user"}.`);
    }
    const res = await call(r, `/_apis/projects?$top=5&api-version=7.1`);
    if (res.status !== 200) return fail(db, r, httpError(kind, res.status));
    const v = res.body as { count?: number; value?: { name: string }[] };
    return ok(db, r, `Connected. ${v.count ?? v.value?.length ?? 0} project(s) visible${v.value?.length ? `: ${v.value.map((p) => p.name).join(", ")}` : ""}.`);
  } catch (e) {
    return fail(db, r, `Couldn't reach ${NAME[kind]}: ${e instanceof Error ? e.message : "network error"}.`);
  }
}
const ok = (db: DatabaseSync, r: Row, detail: string) => {
  db.prepare(`UPDATE work_item_connectors SET last_error = NULL WHERE id = ?`).run(r.id);
  return { ok: true, detail };
};
const fail = (db: DatabaseSync, r: Row, detail: string) => {
  db.prepare(`UPDATE work_item_connectors SET last_error = ? WHERE id = ?`).run(detail, r.id);
  return { ok: false, detail };
};

// ------------------------------------------------------------------ fetching work items

const category = (state: string): WorkItem["statusCategory"] => {
  const s = state.toLowerCase();
  if (["done", "closed", "completed", "resolved", "removed", "released", "cancelled", "won't do"].includes(s)) return "done";
  if (["new", "to do", "todo", "proposed", "open", "backlog", "approved", "ready"].includes(s)) return "todo";
  return "doing";
};

export type FetchedItem = Omit<WorkItem, "kind" | "missing"> & { plans: PlanInfo[]; planKinds: PlanKind[] };

const today = () => new Date().toISOString().slice(0, 10);
export const jiraApi = (r: Row) => (r.username ? 3 : 2);

// The sprint field is a custom field whose id differs per Jira site; found once per connector and process.
const g = globalThis as unknown as { __riqSprintField?: Map<number, { id: string | null; at: number }>; __riqIterations?: Map<string, { dates: Map<string, IterationDates>; at: number }> };
const sprintFields = (g.__riqSprintField ??= new Map());
const iterationCache = (g.__riqIterations ??= new Map());

export async function sprintField(r: Row): Promise<string | null> {
  const hit = sprintFields.get(r.id);
  if (hit && Date.now() - hit.at < 60 * 60_000) return hit.id;
  let id: string | null = null;
  try {
    const res = await call(r, `/rest/api/${jiraApi(r)}/field`);
    if (res.status === 200 && Array.isArray(res.body)) {
      const f = (res.body as { id?: string; schema?: { custom?: string } }[]).find((x) => x.schema?.custom === "com.pyxis.greenhopper.jira:gh-sprint");
      id = f?.id && /^customfield_\d{1,8}$/.test(f.id) ? f.id : null;
    }
  } catch {
    id = null;
  }
  sprintFields.set(r.id, { id, at: Date.now() });
  return id;
}

export const jiraFields = (sprint: string | null) => `summary,issuetype,status,parent,fixVersions,project${sprint ? `,${sprint}` : ""}`;

type JiraIssue = { key: string; fields?: { summary?: string; issuetype?: { name?: string }; status?: { name?: string; statusCategory?: { key?: string } }; parent?: { key?: string }; fixVersions?: unknown[]; project?: { key?: string } } & Record<string, unknown> };

/** One Jira issue (from GET issue or a JQL search) as a cached item with its fix versions and sprints. */
export function jiraItem(r: Row, issue: JiraIssue, sprint: string | null, day = today()): FetchedItem {
  const f = issue.fields ?? {};
  const sc = f.status?.statusCategory?.key;
  const type = f.issuetype?.name ?? "Issue";
  const project = f.project?.key ?? issue.key.split("-")[0] ?? null;
  const plans: PlanInfo[] = [];
  for (const v of Array.isArray(f.fixVersions) ? f.fixVersions.slice(0, 20) : []) {
    const p = jiraVersionPlan(v, project, r.base_url, day);
    if (p) plans.push(p);
  }
  const sv = sprint ? f[sprint] : undefined;
  for (const v of Array.isArray(sv) ? sv.slice(0, 20) : []) {
    const p = jiraSprintPlan(v, project, day);
    if (p) plans.push(p);
  }
  return {
    key: issue.key,
    type,
    level: levelOf(type),
    title: f.summary ?? issue.key,
    status: f.status?.name ?? "Unknown",
    statusCategory: sc === "done" ? "done" : sc === "indeterminate" ? "doing" : sc === "new" ? "todo" : category(f.status?.name ?? ""),
    parentKey: f.parent?.key ?? null,
    url: `${r.base_url}/browse/${issue.key}`,
    plans,
    planKinds: sprint ? ["version", "sprint"] : ["version"],
  };
}

async function fetchJira(r: Row, keys: string[]): Promise<{ items: FetchedItem[]; missing: string[] }> {
  const items: FetchedItem[] = [];
  const missing: string[] = [];
  const sprint = await sprintField(r);
  for (const key of keys) {
    const res = await call(r, `/rest/api/${jiraApi(r)}/issue/${encodeURIComponent(key)}?fields=${jiraFields(sprint)}`);
    if (res.status === 404 || res.status === 403) {
      missing.push(key);
      continue;
    }
    if (res.status !== 200) throw new ConnectorError(httpError("jira", res.status), 502);
    items.push(jiraItem(r, { ...(res.body as JiraIssue), key }, sprint));
  }
  return { items, missing };
}

/** Iteration dates for an Azure DevOps project (cached for an hour; empty when they can't be read). */
export async function iterationDates(r: Row, project: string): Promise<Map<string, IterationDates>> {
  const k = `${r.id}:${project}`;
  const hit = iterationCache.get(k);
  if (hit && Date.now() - hit.at < 60 * 60_000) return hit.dates;
  let dates = new Map<string, IterationDates>();
  try {
    const res = await call(r, `/${encodeURIComponent(project)}/_apis/wit/classificationnodes/Iterations?$depth=6&api-version=7.1`);
    if (res.status === 200) dates = flattenIterations(res.body);
  } catch {
    dates = new Map();
  }
  iterationCache.set(k, { dates, at: Date.now() });
  return dates;
}

/** Forget cached sprint fields and iteration dates (tests). */
export function clearPlanCaches() {
  sprintFields.clear();
  iterationCache.clear();
}

type AzureItem = { id: number; fields: Record<string, string>; relations?: { rel: string; url: string }[] };

export async function fetchAzureIds(r: Row, keys: string[]): Promise<{ items: FetchedItem[]; missing: string[] }> {
  const items: FetchedItem[] = [];
  const found = new Set<string>();
  for (let i = 0; i < keys.length; i += 200) {
    const batch = keys.slice(i, i + 200);
    const res = await call(r, `/_apis/wit/workitems?ids=${batch.join(",")}&$expand=relations&errorPolicy=omit&api-version=7.1`);
    if (res.status !== 200) throw new ConnectorError(httpError("azure", res.status), 502);
    for (const w of ((res.body as { value?: (null | AzureItem)[] }).value ?? [])) {
      if (!w) continue;
      const parent = w.relations?.find((x) => x.rel === "System.LinkTypes.Hierarchy-Reverse")?.url.match(/workItems\/(\d+)$/i)?.[1] ?? null;
      const type = w.fields["System.WorkItemType"] ?? "Work item";
      const project = w.fields["System.TeamProject"] ?? "";
      const state = w.fields["System.State"] ?? "Unknown";
      const path = w.fields["System.IterationPath"];
      const plan = path && project ? azureIterationPlan(path, (await iterationDates(r, project)).get(path), r.base_url, today()) : null;
      found.add(String(w.id));
      items.push({ key: String(w.id), type, level: levelOf(type), title: w.fields["System.Title"] ?? `#${w.id}`, status: state, statusCategory: category(state), parentKey: parent, url: `${r.base_url}/${encodeURIComponent(project)}/_workitems/edit/${w.id}`, plans: plan ? [plan] : [], planKinds: ["iteration"] });
    }
  }
  return { items, missing: keys.filter((k) => !found.has(k)) };
}

/** Save fetched items (and their plans), plus placeholders for the ones the tracker didn't return. */
export function storeItems(db: DatabaseSync, r: Row, items: FetchedItem[], missing: string[] = []) {
  const up = db.prepare(
    `INSERT INTO work_items (connector_id, key, type, level, title, status, status_category, parent_key, url, fetched_at, missing) VALUES (?,?,?,?,?,?,?,?,?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)
     ON CONFLICT(connector_id, key) DO UPDATE SET type = excluded.type, level = excluded.level, title = excluded.title, status = excluded.status, status_category = excluded.status_category, parent_key = excluded.parent_key, url = excluded.url, fetched_at = excluded.fetched_at, missing = excluded.missing`,
  );
  for (const w of items) {
    up.run(r.id, w.key, w.type, w.level, w.title, w.status, w.statusCategory, w.parentKey, w.url, 0);
    recordPlans(db, r.id, w.key, w.plans, w.planKinds);
  }
  for (const k of missing) up.run(r.id, k, "Unknown", "other", k, "Not found", "todo", null, r.kind === "jira" ? `${r.base_url}/browse/${k}` : r.base_url, 1);
}

/** Upsert the plans an item is in and replace its memberships for the plan kinds that were read. */
export function recordPlans(db: DatabaseSync, connectorId: number, itemKey: string, plans: PlanInfo[], kinds: PlanKind[]) {
  savePlans(db, connectorId, plans);
  if (kinds.length) {
    db.prepare(`DELETE FROM work_item_plan_members WHERE connector_id = ? AND item_key = ? AND plan_key IN (SELECT plan_key FROM work_item_plans WHERE connector_id = ? AND kind IN (${kinds.map(() => "?").join(",")}))`).run(connectorId, itemKey, connectorId, ...kinds);
  }
  const ins = db.prepare(`INSERT OR IGNORE INTO work_item_plan_members (connector_id, plan_key, item_key) VALUES (?, ?, ?)`);
  for (const p of plans) ins.run(connectorId, p.planKey, itemKey);
}

export function savePlans(db: DatabaseSync, connectorId: number, plans: PlanInfo[]) {
  const up = db.prepare(
    `INSERT INTO work_item_plans (connector_id, plan_key, kind, name, project, state, start_date, end_date, url, updated_at) VALUES (?,?,?,?,?,?,?,?,?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(connector_id, plan_key) DO UPDATE SET name = excluded.name, project = COALESCE(excluded.project, project), state = excluded.state,
       start_date = COALESCE(excluded.start_date, start_date), end_date = COALESCE(excluded.end_date, end_date), url = COALESCE(excluded.url, url), updated_at = excluded.updated_at`,
  );
  for (const p of plans) up.run(connectorId, p.planKey, p.kind, p.name, p.project, p.state, p.startDate, p.endDate, p.url);
}

/**
 * Fetch the referenced work items that aren't cached (or are stale), then walk up their parents.
 * Never throws: a failing tracker records last_error and leaves the cache as it was.
 */
export async function refreshWorkItems(db: DatabaseSync, userId: number, refs: WorkItemRef[], opts: { force?: boolean } = {}): Promise<{ fetched: number; errors: string[] }> {
  let fetched = 0;
  const errors: string[] = [];
  for (const r of connectorRows(db, userId)) {
    const wanted = new Set(refs.filter((x) => x.kind === r.kind).map((x) => x.key));
    if (!wanted.size) continue;
    try {
      let todo = [...wanted];
      const seen = new Set<string>();
      for (let depth = 0; depth <= MAX_DEPTH && todo.length && fetched < MAX_FETCH; depth++) {
        const cutoff = new Date(Date.now() - FRESH_MS).toISOString();
        const stale = todo.filter((k) => {
          if (seen.has(k)) return false;
          seen.add(k);
          if (opts.force && depth === 0) return true;
          const c = db.prepare(`SELECT fetched_at FROM work_items WHERE connector_id = ? AND key = ?`).get(r.id, k) as unknown as { fetched_at: string } | undefined;
          return !c || c.fetched_at < cutoff;
        }).slice(0, MAX_FETCH - fetched);
        const got = stale.length ? await (r.kind === "jira" ? fetchJira(r, stale) : fetchAzureIds(r, stale)) : { items: [], missing: [] };
        storeItems(db, r, got.items, got.missing);
        fetched += got.items.length + got.missing.length;
        // next level: parents of everything at this level, cached or just fetched
        const parents = todo
          .map((k) => (db.prepare(`SELECT parent_key FROM work_items WHERE connector_id = ? AND key = ?`).get(r.id, k) as unknown as { parent_key: string | null } | undefined)?.parent_key)
          .filter((p): p is string => !!p && !seen.has(p));
        todo = [...new Set(parents)];
      }
      db.prepare(`UPDATE work_item_connectors SET last_sync_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL WHERE id = ?`).run(r.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${NAME[r.kind]}: ${msg}`);
      db.prepare(`UPDATE work_item_connectors SET last_error = ? WHERE id = ?`).run(msg, r.id);
    }
  }
  return { fetched, errors };
}

/** Cached items for these references plus all their ancestors, keyed "kind:key". */
export function cachedWorkItems(db: DatabaseSync, userId: number, refs: WorkItemRef[]): Map<string, WorkItem> {
  const out = new Map<string, WorkItem>();
  const byKind = new Map(connectorRows(db, userId).map((r) => [r.kind, r]));
  const get = (kind: TrackerKind, key: string, depth: number) => {
    const r = byKind.get(kind);
    if (!r || depth > MAX_DEPTH + 1 || out.has(`${kind}:${key}`)) return;
    const w = db.prepare(`SELECT * FROM work_items WHERE connector_id = ? AND key = ?`).get(r.id, key) as unknown as { key: string; type: string; level: WorkLevel; title: string; status: string; status_category: WorkItem["statusCategory"]; parent_key: string | null; url: string; missing: number } | undefined;
    if (!w) return;
    out.set(`${kind}:${key}`, { kind, key: w.key, type: w.type, level: w.level, title: w.title, status: w.status, statusCategory: w.status_category, parentKey: w.parent_key, url: w.url, missing: Boolean(w.missing) });
    if (w.parent_key) get(kind, w.parent_key, depth + 1);
  };
  for (const r of refs) get(r.kind, r.key, 0);
  return out;
}

export const trackerName = (k: TrackerKind) => NAME[k];
