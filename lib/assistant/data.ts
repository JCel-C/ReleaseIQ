import type { DatabaseSync } from "node:sqlite";
import { analyze } from "../ai";
import { analytics as demoAnalytics, getRelease, releases as demoReleases, serviceContext } from "../data";
import { loadAssessmentDocument } from "../engine";
import type { Assessment } from "../engine/types";
import { listAudit } from "../governance/audit";
import { governanceFor, governanceSummary, listSubjects, syncApprovals } from "../governance/store";
import { analytics, liveDetail, overview, prItems, releaseItems, type LiveItem } from "../live/views";
import { listIncidents, similarForRelease } from "../memory/store";

/**
 * What the assistant can read. Every method returns plain, compact JSON for the model.
 * Two implementations: the signed-in user's own data (every query scoped to their user id)
 * and the Contoso Bank demo data shown to users without a connected repository.
 * Read-only by design: the assistant explains, it never approves, changes or deletes anything.
 */
export interface AssistantData {
  mode: "live" | "demo";
  overview(): unknown;
  listChanges(f: ChangeFilter): unknown;
  getChange(id: string): unknown | null;
  governance(): unknown;
  analytics(): unknown;
  incidents(): unknown;
  auditLog(f: { action?: string; search?: string; limit: number }): unknown;
}

export interface ChangeFilter {
  kind: "release" | "pr" | "all";
  levels?: string[];
  decision?: string;
  repository?: string;
  limit: number;
}

const compactItem = (x: LiveItem) => ({
  id: x.href.replace("/releases/", ""),
  kind: x.kind,
  repository: x.repository,
  label: x.label,
  title: x.title,
  author: x.author,
  at: x.at,
  risk: x.risk,
  level: x.level,
  decision: x.decision,
  conditions: x.conditions,
  mainDriver: x.driver,
  status: x.status,
  link: x.href,
});

const matches = (f: ChangeFilter) => (x: { kind: string; level: string; decision: string; repository: string }) =>
  (f.kind === "all" || x.kind === f.kind) &&
  (!f.levels?.length || f.levels.includes(x.level)) &&
  (!f.decision || x.decision.toLowerCase() === f.decision.toLowerCase()) &&
  (!f.repository || x.repository.toLowerCase().includes(f.repository.toLowerCase()));

function assessmentSummary(a: Assessment) {
  const drivers = a.explanations
    .filter((e) => e.dimension === "risk" && e.points !== 0)
    .sort((x, y) => Math.abs(y.points) - Math.abs(x.points))
    .slice(0, 8)
    .map((e) => ({ factor: e.label, points: e.points, why: e.rationale, evidence: e.evidence.slice(0, 3).map((v) => `${v.ref} ${v.title}`) }));
  return {
    tag: a.tagName,
    risk: a.risk,
    confidence: a.confidence,
    businessImpact: a.businessImpact,
    technicalImpact: a.technicalImpact,
    blastRadius: { level: a.blastRadius.level, summary: a.blastRadius.summary, components: a.blastRadius.components },
    rollback: { level: a.rollback.level, summary: a.rollback.summary, strategy: a.rollback.strategy },
    recommendation: a.recommendation,
    summary: a.summary,
    riskDrivers: drivers,
    signals: {
      pulls: a.signals.pullCount,
      commits: a.signals.commitCount,
      authors: a.signals.authorCount,
      firstTimeAuthors: a.signals.firstTimeAuthors,
      semverBump: a.signals.semverBump,
      breakingChanges: a.signals.breakingChanges,
      reverts: a.signals.reverts,
      hotfixes: a.signals.hotfixes,
      testChanges: a.signals.testChanges,
      daysSincePrevious: a.signals.daysSincePrevious,
    },
    engineVersion: a.engineVersion,
  };
}

// ------------------------------------------------------------------ live

export function liveData(db: DatabaseSync, userId: number, now = new Date()): AssistantData {
  return {
    mode: "live",
    overview() {
      const o = overview(db, userId, now);
      const g = governanceSummary(db, userId);
      return {
        connectedRepositories: o.repositories,
        kpis: o.kpis,
        riskDistribution: o.distribution,
        governance: { openChanges: g.openChanges, gates: g.gates, pendingApprovals: g.pendingApprovals },
        highestRiskOpenPrs: o.openPrs.slice(0, 8).map(compactItem),
        recentReleases: o.recentReleases.slice(0, 8).map(compactItem),
        lastActivityAt: o.lastActivityAt,
      };
    },
    listChanges(f) {
      const all = [...prItems(db, userId, "all"), ...releaseItems(db, userId, 500)].filter(matches(f));
      all.sort((a, b) => (b.at > a.at ? 1 : -1));
      return { total: all.length, items: all.slice(0, f.limit).map(compactItem) };
    },
    getChange(id) {
      const d = liveDetail(db, userId, id, (repoId, releaseId) => loadAssessmentDocument(db, repoId, releaseId));
      if (!d) return null;
      syncApprovals(db, userId);
      const ref = d.kind === "release" ? d.releaseId! : d.prNumber!;
      const gov = governanceFor(db, userId, { type: d.kind, repositoryId: d.repositoryId, ref, author: d.author, assessment: d.assessment });
      const similar = d.kind === "release" ? similarForRelease(db, userId, d.releaseId!, 3) : null;
      return {
        id,
        kind: d.kind,
        repository: d.repository,
        author: d.author,
        status: d.status,
        at: d.at,
        assessedAt: d.assessedAt,
        link: `/releases/${id}`,
        githubUrl: d.url,
        assessment: assessmentSummary(d.assessment),
        policyGate: {
          status: gov.gate.status,
          summary: gov.gate.summary,
          issues: gov.gate.results.filter((r) => ["blocked", "warning", "action"].includes(r.outcome)).map((r) => ({ policy: r.name, outcome: r.outcome, detail: r.detail })),
        },
        approvals: gov.approvals.filter((a) => a.input_hash === d.assessment.inputHash && a.status !== "superseded").map((a) => ({ role: a.role, status: a.status, reason: a.reason, decidedBy: a.decided_by, decidedAt: a.decided_at, comment: a.comment })),
        similarPastReleases: similar && {
          insight: similar.insight.statement,
          lessons: similar.insight.lessons,
          releases: similar.similar.map((s) => ({ service: s.entry.service, tag: s.entry.tag, similarity: Math.round(s.similarity * 100), outcome: s.entry.outcome?.status ?? "unknown", sharedTraits: s.sharedTraits })),
        },
      };
    },
    governance() {
      const g = governanceSummary(db, userId);
      const subjects = listSubjects(db, userId);
      const needsAttention = subjects
        .map((s) => ({ s, gate: governanceFor(db, userId, s).gate }))
        .filter((x) => x.gate.status !== "Compliant")
        .map(({ s, gate }) => ({
          id: s.href.replace("/releases/", ""),
          change: `${s.repository} ${s.label}`,
          gate: gate.status,
          summary: gate.summary,
          issues: gate.results.filter((r) => ["blocked", "warning", "action"].includes(r.outcome)).map((r) => `${r.name}: ${r.detail}`),
          link: s.href,
        }));
      const pending = db
        .prepare(`SELECT a.subject_type, a.subject_ref, a.repository_id, a.subject_label, a.role, a.reason, a.created_at, r.full_name FROM approvals a JOIN repositories r ON r.id = a.repository_id WHERE a.user_id = ? AND a.status = 'pending' ORDER BY a.created_at`)
        .all(userId) as unknown as { subject_type: string; subject_ref: number; repository_id: number; subject_label: string; role: string; reason: string; created_at: string; full_name: string }[];
      return {
        openChanges: g.openChanges,
        gates: g.gates,
        policyViolations: g.violations,
        needsAttention,
        pendingApprovals: pending.map((p) => ({
          change: `${p.full_name} ${p.subject_label}`,
          role: p.role,
          reason: p.reason,
          requestedAt: p.created_at,
          link: p.subject_type === "pr" ? `/releases/pr-${p.repository_id}-${p.subject_ref}` : `/releases/live-${p.subject_ref}`,
        })),
      };
    },
    analytics() {
      const a = analytics(db, userId, now);
      return { weeks: a.labels, avgRiskByWeek: a.avgRisk, maxRiskByWeek: a.maxRisk, decisionsByWeek: a.decisions, topRiskDrivers: a.drivers, avgRiskByService: a.byRepository, outcomes: a.outcomes, totals: a.totals };
    },
    incidents() {
      return listIncidents(db, userId).map((i) => ({
        ref: i.external_ref,
        title: i.title,
        severity: i.severity,
        startedAt: i.started_at,
        resolvedAt: i.resolved_at,
        customerImpactMinutes: i.customer_impact_minutes,
        summary: i.summary,
        linkedReleases: i.releases.map((r) => ({ release: `${r.full_name} ${r.tag_name}`, relation: r.relation, link: `/releases/live-${r.release_id}` })),
      }));
    },
    auditLog(f) {
      return listAudit(db, { userId, action: f.action, q: f.search, limit: f.limit }).map((e) => ({ at: e.at, actor: e.actor, action: e.action, subject: e.subject, summary: e.summary }));
    },
  };
}

// ------------------------------------------------------------------ demo

const demoItem = (r: (typeof demoReleases)[number]) => {
  const a = analyze(r);
  return {
    id: r.id,
    kind: "release" as const,
    repository: r.service,
    label: `${r.name} ${r.version}`,
    title: r.summary,
    author: r.owner.name,
    at: r.scheduledFor,
    risk: a.risk.score,
    level: a.risk.level,
    decision: a.recommendation,
    conditions: a.conditions.length,
    mainDriver: a.risk.factors[0]?.label ?? null,
    status: r.status,
    environment: r.environment,
    link: `/releases/${r.id}`,
  };
};

export function demoData(): AssistantData {
  return {
    mode: "demo",
    overview() {
      const items = demoReleases.map(demoItem);
      const distribution: Record<string, number> = { Low: 0, Medium: 0, High: 0, Critical: 0 };
      for (const i of items) distribution[i.level]++;
      const byStatus: Record<string, number> = {};
      for (const r of demoReleases) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      return {
        organisation: "Contoso Bank (demo data)",
        releases: items.length,
        byStatus,
        riskDistribution: distribution,
        // Same rule as the dashboard briefing: pending approval or in review
        awaitingDecision: items.filter((i) => i.status === "Pending approval" || i.status === "In review").length,
        pipeline: items.sort((a, b) => b.risk - a.risk),
        changeFailureRateLastWeek: demoAnalytics.changeFailureRate.at(-1),
      };
    },
    listChanges(f) {
      if (f.kind === "pr") return { total: 0, items: [], note: "The demo data has releases only." };
      const items = demoReleases.map(demoItem).filter(matches(f));
      return { total: items.length, items: items.slice(0, f.limit) };
    },
    getChange(id) {
      const r = getRelease(id);
      if (!r) return null;
      const a = analyze(r);
      return {
        id: r.id,
        name: `${r.name} ${r.version}`,
        service: r.service,
        team: r.team,
        environment: r.environment,
        status: r.status,
        owner: `${r.owner.name} (${r.owner.role})`,
        scheduledFor: r.scheduledFor,
        summary: r.summary,
        tickets: r.tickets,
        link: `/releases/${r.id}`,
        risk: { score: a.risk.score, level: a.risk.level, drivers: a.risk.factors.map((f) => ({ factor: f.label, points: f.direction === "increase" ? f.impact : -f.impact, evidence: f.evidence })) },
        recommendation: a.recommendation,
        confidence: a.confidence,
        headline: a.headline,
        narrative: a.narrative,
        conditions: a.conditions,
        mitigations: a.mitigations.map((m) => ({ title: m.title, riskReduction: m.riskReduction, effort: m.effort })),
        projectedScoreWithMitigations: a.projectedScore,
        policyChecks: r.policyChecks.map((c) => ({ name: c.name, category: c.category, status: c.status, detail: c.detail })),
        approvals: r.approvals.map((p) => ({ approver: p.approver.name, team: p.team, status: p.status, at: p.at, comment: p.comment })),
        blastRadius: a.blastRadius,
        similarIncidents: a.similarIncidents,
        signals: r.signals,
        changes: r.changes.map((c) => ({ pr: c.id, title: c.title, author: c.author, risk: c.risk, area: c.area })),
      };
    },
    governance() {
      const open = demoReleases.filter((r) => !["Deployed", "Rolled back"].includes(r.status));
      return {
        openChanges: open.length,
        needsAttention: open
          .map((r) => ({ r, failing: r.policyChecks.filter((c) => c.status !== "pass") }))
          .filter((x) => x.failing.length)
          .map(({ r, failing }) => ({ id: r.id, change: `${r.name} ${r.version}`, status: r.status, issues: failing.map((c) => `${c.name} (${c.status}): ${c.detail}`), link: `/releases/${r.id}` })),
        pendingApprovals: open.flatMap((r) => r.approvals.filter((p) => p.status === "pending").map((p) => ({ change: `${r.name} ${r.version}`, approver: p.approver.name, team: p.team, link: `/releases/${r.id}` }))),
      };
    },
    analytics() {
      return { note: "Weekly series, oldest first.", ...demoAnalytics, weeks: ["W37", "W38", "W39", "W40", "W41", "W42", "W43", "W44", "W45", "W46", "W47", "W48"] };
    },
    incidents() {
      const seen = new Map<string, unknown>();
      for (const [service, ctx] of Object.entries(serviceContext)) for (const i of ctx.incidents) if (!seen.has(i.id)) seen.set(i.id, { ...i, service });
      return [...seen.values()];
    },
    auditLog(f) {
      const events = demoReleases
        .flatMap((r) => r.timeline.map((t) => ({ at: t.at, actor: t.actor ?? "system", action: t.kind, subject: `${r.name} ${r.version}`, summary: t.detail ? `${t.title}: ${t.detail}` : t.title })))
        .filter((e) => (!f.action || e.action.startsWith(f.action)) && (!f.search || JSON.stringify(e).toLowerCase().includes(f.search.toLowerCase())));
      return events.slice(0, f.limit);
    },
  };
}
