import type { DatabaseSync } from "node:sqlite";
import { analyze } from "./ai";
import { releases as demoReleases, serviceContext } from "./data";
import { demoGraph } from "./graph/demo";
import { loadGraph } from "./graph/server";
import type { DependencyGraph, EdgeType, GraphNode } from "./graph/types";
import { prItems, releaseItems, repositoriesOf, type Level } from "./live/views";
import { toIso } from "./notifications";
import { DEMO_COSTS, DEMO_METHODOLOGY } from "./demoInsights";
import { DEFAULT_COSTS } from "./downtime";
import { getSettings, methodologyFor, serviceCosts, type WorkspaceSettings } from "./workspace";

/**
 * Service inventory: one row per service (a connected repository, or a service in the
 * demo catalog) with its latest release, open PRs, risk trend, outcomes, sync state and
 * dependencies from the Dependency Graph Engine.
 */

export interface ServiceLink {
  id: string;
  label: string;
  kind: GraphNode["kind"];
  via: EdgeType;
  connected: boolean;
}

export interface ServiceRow {
  id: string;
  name: string;
  repository: string | null;
  url: string | null;
  language: string | null;
  description: string | null;
  criticality: GraphNode["criticality"] | null;
  audience: string | null;
  latestRelease: { label: string; at: string; risk: number; level: Level; decision: string; href: string; status: string } | null;
  releases90d: number;
  avgRisk90d: number | null;
  openPrs: number;
  riskiestOpenPr: { label: string; title: string | null; risk: number; level: Level; href: string } | null;
  outcomes: { recorded: number; bad: number };
  changeFailureRate: number | null;
  incidents30d: number | null;
  lastSyncedAt: string | null;
  syncStatus: "ok" | "failed" | "never" | "demo";
  syncError: string | null;
  dependsOn: ServiceLink[];
  usedBy: ServiceLink[];
  href: string;
  repositoryId: number | null;
  methodology: { id: string | null; source: string };
  /** Downtime cost per hour in the workspace currency; "default" = from criticality. */
  costPerHour: { value: number; source: "set" | "default" };
}

export interface Inventory {
  mode: "live" | "demo";
  settings: WorkspaceSettings;
  services: ServiceRow[];
  totals: { services: number; highRisk: number; openPrs: number; failingSyncs: number; dependencies: number };
}

const BAD = new Set(["Hotfixed", "Rolled back", "Incident", "Degraded"]);

function links(graph: DependencyGraph, id: string) {
  const node = new Map(graph.nodes.map((n) => [n.id, n]));
  const mk = (otherId: string, via: EdgeType): ServiceLink => {
    const n = node.get(otherId);
    return { id: otherId, label: n?.label ?? otherId, kind: n?.kind ?? "service", via, connected: n?.connected ?? false };
  };
  const byName = (a: ServiceLink, b: ServiceLink) => a.label.localeCompare(b.label);
  return {
    dependsOn: graph.edges.filter((e) => e.from === id).map((e) => mk(e.to, e.type)).sort(byName),
    usedBy: graph.edges.filter((e) => e.to === id).map((e) => mk(e.from, e.type)).sort(byName),
  };
}

function totals(services: ServiceRow[]): Inventory["totals"] {
  return {
    services: services.length,
    highRisk: services.filter((s) => (s.latestRelease && (s.latestRelease.level === "High" || s.latestRelease.level === "Critical")) || (s.riskiestOpenPr && (s.riskiestOpenPr.level === "High" || s.riskiestOpenPr.level === "Critical"))).length,
    openPrs: services.reduce((n, s) => n + s.openPrs, 0),
    failingSyncs: services.filter((s) => s.syncStatus === "failed").length,
    dependencies: services.reduce((n, s) => n + s.dependsOn.length, 0),
  };
}

function costOf(id: string, criticality: GraphNode["criticality"] | undefined, costs: Record<string, number>, defaults: WorkspaceSettings["costByCriticality"]): ServiceRow["costPerHour"] {
  if (costs[id] !== undefined) return { value: costs[id], source: "set" };
  return { value: defaults[criticality === "high" || criticality === "low" ? criticality : "medium"], source: "default" };
}

const riskOrder = (s: ServiceRow) => Math.max(s.latestRelease?.risk ?? 0, s.riskiestOpenPr?.risk ?? 0);

// ------------------------------------------------------------------ live

export function serviceInventory(db: DatabaseSync, userId: number, now = new Date(), scope?: number[] | null): Inventory {
  const repos = repositoriesOf(db, userId).filter((r) => !scope || scope.includes(r.id));
  const meta = new Map(
    (db.prepare(`SELECT id, html_url, language, description FROM repositories WHERE user_id = ?`).all(userId) as unknown as { id: number; html_url: string; language: string | null; description: string | null }[]).map((r) => [r.id, r]),
  );
  const lastSync = new Map(
    (
      db
        .prepare(`SELECT s.repository_id, s.status, s.error FROM sync_runs s JOIN repositories r ON r.id = s.repository_id WHERE r.user_id = ? AND s.id = (SELECT id FROM sync_runs WHERE repository_id = s.repository_id ORDER BY id DESC LIMIT 1)`)
        .all(userId) as unknown as { repository_id: number; status: string; error: string | null }[]
    ).map((s) => [s.repository_id, s]),
  );
  const releases = releaseItems(db, userId, 2000);
  const prs = prItems(db, userId, "open");
  const graph = loadGraph(db, userId);
  const nodeByRepo = new Map(graph.nodes.filter((n) => n.repositoryId).map((n) => [n.repositoryId!, n]));
  const since90 = new Date(now.getTime() - 90 * 86400_000).toISOString();
  const settings = getSettings(db, userId);
  const costs = serviceCosts(db, userId);

  const services = repos.map((r): ServiceRow => {
    const m = meta.get(r.id);
    const rel = releases.filter((x) => x.repositoryId === r.id);
    const recent = rel.filter((x) => toIso(x.at) >= since90);
    const open = prs.filter((x) => x.repositoryId === r.id);
    const riskiest = [...open].sort((a, b) => b.risk - a.risk)[0];
    const recorded = rel.filter((x) => x.status !== "Released" && x.status !== "Not deployed");
    const bad = recorded.filter((x) => BAD.has(x.status)).length;
    const node = nodeByRepo.get(r.id);
    const sync = lastSync.get(r.id);
    const latest = rel[0];
    return {
      id: node?.id ?? r.name.toLowerCase(),
      name: r.name,
      repository: r.full_name,
      url: m?.html_url ?? null,
      language: m?.language ?? null,
      description: m?.description ?? null,
      criticality: node?.criticality ?? null,
      audience: node?.audience ?? null,
      latestRelease: latest ? { label: latest.label, at: toIso(latest.at), risk: latest.risk, level: latest.level, decision: latest.decision, href: latest.href, status: latest.status } : null,
      releases90d: recent.length,
      avgRisk90d: recent.length ? Math.round(recent.reduce((s, x) => s + x.risk, 0) / recent.length) : null,
      openPrs: open.length,
      riskiestOpenPr: riskiest ? { label: riskiest.label, title: riskiest.title, risk: riskiest.risk, level: riskiest.level, href: riskiest.href } : null,
      outcomes: { recorded: recorded.length, bad },
      changeFailureRate: recorded.length ? Math.round((bad / recorded.length) * 1000) / 10 : null,
      incidents30d: null,
      lastSyncedAt: r.last_synced_at ? toIso(r.last_synced_at) : null,
      syncStatus: sync?.status === "failed" ? "failed" : r.last_synced_at ? "ok" : "never",
      syncError: sync?.status === "failed" ? sync.error : null,
      ...(node ? links(graph, node.id) : { dependsOn: [], usedBy: [] }),
      href: latest?.href ?? riskiest?.href ?? "/releases",
      repositoryId: r.id,
      methodology: (({ methodology, source }) => ({ id: methodology, source }))(methodologyFor(db, userId, r.id, settings)),
      costPerHour: costOf(node?.id ?? r.name.toLowerCase(), node?.criticality, costs, settings.costByCriticality),
    };
  });
  services.sort((a, b) => riskOrder(b) - riskOrder(a) || a.name.localeCompare(b.name));
  return { mode: "live", settings, services, totals: totals(services) };
}

// ------------------------------------------------------------------ demo

export function demoInventory(): Inventory {
  const services = demoGraph.nodes
    .filter((n) => n.kind === "service")
    .map((n): ServiceRow => {
      const rels = demoReleases.filter((r) => r.service === n.id);
      const scored = rels.map((r) => ({ r, a: analyze(r) }));
      const latest = scored.sort((x, y) => (x.r.scheduledFor < y.r.scheduledFor ? 1 : -1))[0];
      const recorded = rels.filter((r) => r.status === "Deployed" || r.status === "Rolled back");
      const bad = recorded.filter((r) => r.status === "Rolled back").length;
      const incidents = serviceContext[n.id]?.incidents.length ?? 0;
      return {
        id: n.id,
        name: n.label,
        repository: `contoso/${n.id}`,
        url: null,
        language: null,
        description: null,
        criticality: n.criticality ?? null,
        audience: n.audience ?? null,
        latestRelease: latest ? { label: `${latest.r.name} ${latest.r.version}`, at: latest.r.scheduledFor, risk: latest.a.risk.score, level: latest.a.risk.level, decision: latest.a.recommendation, href: `/releases/${latest.r.id}`, status: latest.r.status } : null,
        releases90d: rels.length,
        avgRisk90d: scored.length ? Math.round(scored.reduce((s, x) => s + x.a.risk.score, 0) / scored.length) : null,
        openPrs: rels.reduce((s, r) => s + (r.status === "Deployed" || r.status === "Rolled back" ? 0 : r.changes.length), 0),
        riskiestOpenPr: null,
        outcomes: { recorded: recorded.length, bad },
        changeFailureRate: recorded.length ? Math.round((bad / recorded.length) * 1000) / 10 : null,
        incidents30d: incidents,
        lastSyncedAt: null,
        syncStatus: "demo",
        syncError: null,
        ...links(demoGraph, n.id),
        href: latest ? `/releases/${latest.r.id}` : "/releases",
        repositoryId: null,
        methodology: { id: DEMO_METHODOLOGY[n.id] ?? null, source: DEMO_METHODOLOGY[n.id] ? "demo team" : "not set" },
        costPerHour: costOf(n.id, n.criticality, DEMO_COSTS, DEFAULT_COSTS),
      };
    });
  services.sort((a, b) => riskOrder(b) - riskOrder(a) || a.name.localeCompare(b.name));
  return { mode: "demo", settings: { currency: "USD", defaultMethodology: null, costByCriticality: { ...DEFAULT_COSTS }, aiEnabled: false }, services, totals: totals(services) };
}

