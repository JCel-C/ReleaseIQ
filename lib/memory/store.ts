import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../db";
import type { Assessment } from "../engine/types";
import { featuresFromAssessment } from "./features";
import { inferOutcome } from "./outcomes";
import { findSimilar, historicalInsight, compareFeatures } from "./similarity";
import type { IncidentLink, IncidentRelation, MemoryEntry, Outcome, OutcomeStatus, Severity, SimilarityResult, ReleaseFeatures } from "./types";

export const OUTCOME_STATUSES: OutcomeStatus[] = ["success", "degraded", "hotfixed", "rolled_back", "incident", "not_deployed"];
export const SEVERITIES: Severity[] = ["SEV1", "SEV2", "SEV3", "SEV4"];
export const RELATIONS: IncidentRelation[] = ["caused", "contributed", "related"];

// --------------------------------------------------------------- capture

/** Create or refresh a release's memory. The decision snapshot is written once; the fingerprint follows the inputs. */
export function captureMemory(db: DatabaseSync, repositoryId: number, service: string, publishedAt: string, a: Assessment) {
  db.prepare(
    `INSERT INTO release_memory (release_id, repository_id, service, tag, published_at, decision_risk_score, decision_risk_level, decision_confidence,
       decision_recommendation, decision_engine_version, decision_input_hash, decision_summary, features)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(release_id) DO UPDATE SET service = excluded.service, tag = excluded.tag, published_at = excluded.published_at,
       features = excluded.features, updated_at = datetime('now')`,
  ).run(a.releaseId, repositoryId, service, a.tagName, publishedAt, a.risk.score, a.risk.level, a.confidence.score, a.recommendation.decision, a.engineVersion, a.inputHash, a.summary, JSON.stringify(featuresFromAssessment(a, service)));
}

// --------------------------------------------------------------- outcomes

export function setOutcome(db: DatabaseSync, releaseId: number, o: { status: OutcomeStatus; notes?: string | null; deployedAt?: string | null; userId: number }) {
  db.prepare(
    `INSERT INTO release_outcomes (release_id, status, source, confidence, evidence, notes, deployed_at, recorded_by)
     VALUES (?, ?, 'manual', 1, '["Recorded manually"]', ?, ?, ?)
     ON CONFLICT(release_id) DO UPDATE SET status = excluded.status, source = 'manual', confidence = 1, evidence = excluded.evidence,
       notes = excluded.notes, deployed_at = excluded.deployed_at, recorded_by = excluded.recorded_by, recorded_at = datetime('now')`,
  ).run(releaseId, o.status, o.notes ?? null, o.deployedAt ?? null, o.userId);
}

/** Infer outcomes for a repository's releases from what happened next. Never touches manual outcomes. */
export function inferRepositoryOutcomes(db: DatabaseSync, repositoryId: number): number {
  const rels = db
    .prepare(`SELECT id, tag_name AS tag, COALESCE(published_at, created_at) AS ts FROM releases WHERE repository_id = ? AND draft = 0 ORDER BY ts, id`)
    .all(repositoryId) as unknown as { id: number; tag: string; ts: string }[];
  const dataUntil = (db.prepare(`SELECT MAX(t) AS t FROM (SELECT MAX(committed_at) t FROM commits WHERE repository_id = ? UNION ALL SELECT MAX(updated_at) FROM pull_requests WHERE repository_id = ? UNION ALL SELECT MAX(COALESCE(published_at, created_at)) FROM releases WHERE repository_id = ?)`).get(repositoryId, repositoryId, repositoryId) as unknown as { t: string | null }).t;
  let n = 0;
  rels.forEach((r, i) => {
    const manual = db.prepare(`SELECT 1 FROM release_outcomes WHERE release_id = ? AND source = 'manual'`).get(r.id);
    if (manual) return;
    const next = rels[i + 1];
    const attributed = (db.prepare(`SELECT attributed_pulls FROM release_assessments WHERE release_id = ?`).get(r.id) as unknown as { attributed_pulls: string } | undefined)?.attributed_pulls;
    const nums = attributed ? (JSON.parse(attributed) as number[]) : [];
    const pulls = nums.length ? (db.prepare(`SELECT number, title FROM pull_requests WHERE repository_id = ? AND number IN (${nums.map(() => "?").join(",")})`).all(repositoryId, ...nums) as unknown as { number: number; title: string }[]) : [];
    const nextTexts = next
      ? [
          ...(db.prepare(`SELECT title || char(10) || COALESCE(body, '') AS t FROM pull_requests WHERE repository_id = ? AND merged = 1 AND merged_at > ? AND merged_at <= ?`).all(repositoryId, r.ts, next.ts) as unknown as { t: string }[]).map((x) => x.t),
          ...(db.prepare(`SELECT message AS t FROM commits WHERE repository_id = ? AND committed_at > ? AND committed_at <= ?`).all(repositoryId, r.ts, next.ts) as unknown as { t: string }[]).map((x) => x.t),
        ]
      : [];
    const o = inferOutcome({ tag: r.tag, publishedAt: r.ts, attributedPulls: pulls, next: next ? { tag: next.tag, publishedAt: next.ts, changeTexts: nextTexts } : null, dataUntil: dataUntil ?? r.ts });
    if (!o) {
      db.prepare(`DELETE FROM release_outcomes WHERE release_id = ? AND source = 'inferred'`).run(r.id);
      return;
    }
    db.prepare(
      `INSERT INTO release_outcomes (release_id, status, source, confidence, evidence) VALUES (?, ?, 'inferred', ?, ?)
       ON CONFLICT(release_id) DO UPDATE SET status = excluded.status, confidence = excluded.confidence, evidence = excluded.evidence, recorded_at = datetime('now')
       WHERE release_outcomes.source = 'inferred'`,
    ).run(r.id, o.status, o.confidence, JSON.stringify(o.evidence));
    n++;
  });
  return n;
}

// --------------------------------------------------------------- incidents

export function createIncident(db: DatabaseSync, userId: number, i: { externalRef: string; title: string; severity: Severity; startedAt: string; resolvedAt?: string | null; customerImpactMinutes?: number | null; summary?: string | null }, links: { releaseId: number; relation: IncidentRelation }[]) {
  return transaction(db, () => {
    db.prepare(
      `INSERT INTO incidents (user_id, external_ref, title, severity, started_at, resolved_at, customer_impact_minutes, summary) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, external_ref) DO UPDATE SET title = excluded.title, severity = excluded.severity, started_at = excluded.started_at,
         resolved_at = excluded.resolved_at, customer_impact_minutes = excluded.customer_impact_minutes, summary = excluded.summary`,
    ).run(userId, i.externalRef, i.title, i.severity, i.startedAt, i.resolvedAt ?? null, i.customerImpactMinutes ?? null, i.summary ?? null);
    const id = (db.prepare(`SELECT id FROM incidents WHERE user_id = ? AND external_ref = ?`).get(userId, i.externalRef) as unknown as { id: number }).id;
    const ins = db.prepare(`INSERT INTO incident_releases (incident_id, release_id, relation) VALUES (?, ?, ?) ON CONFLICT(incident_id, release_id) DO UPDATE SET relation = excluded.relation`);
    for (const l of links) ins.run(id, l.releaseId, l.relation);
    return id;
  });
}

interface IncidentRow {
  id: number;
  user_id: number;
  external_ref: string;
  title: string;
  severity: Severity;
  started_at: string;
  resolved_at: string | null;
  customer_impact_minutes: number | null;
  summary: string | null;
  created_at: string;
}

export function listIncidents(db: DatabaseSync, userId: number) {
  const rows = db.prepare(`SELECT * FROM incidents WHERE user_id = ? ORDER BY started_at DESC, id DESC`).all(userId) as unknown as IncidentRow[];
  const links = db
    .prepare(`SELECT ir.incident_id, ir.release_id, ir.relation, r.tag_name, r.repository_id, rp.full_name FROM incident_releases ir JOIN releases r ON r.id = ir.release_id JOIN repositories rp ON rp.id = r.repository_id WHERE rp.user_id = ?`)
    .all(userId) as unknown as { incident_id: number; release_id: number; relation: string; tag_name: string; repository_id: number; full_name: string }[];
  return rows.map((r) => ({ ...r, releases: links.filter((l) => l.incident_id === r.id).map(({ incident_id: _, ...l }) => l) }));
}

// --------------------------------------------------------------- reads

interface MemoryRow {
  release_id: number; repository_id: number; service: string; tag: string; published_at: string;
  decision_risk_score: number; decision_risk_level: string; decision_confidence: number; decision_recommendation: string;
  decision_engine_version: string; decision_summary: string; features: string;
  o_status: string | null; o_source: string | null; o_confidence: number | null; o_evidence: string | null; o_notes: string | null; o_deployed_at: string | null; o_recorded_at: string | null;
}

export function listMemory(db: DatabaseSync, userId: number): MemoryEntry[] {
  const rows = db
    .prepare(
      `SELECT m.*, o.status o_status, o.source o_source, o.confidence o_confidence, o.evidence o_evidence, o.notes o_notes, o.deployed_at o_deployed_at, o.recorded_at o_recorded_at
       FROM release_memory m JOIN repositories r ON r.id = m.repository_id LEFT JOIN release_outcomes o ON o.release_id = m.release_id
       WHERE r.user_id = ? ORDER BY m.published_at DESC, m.release_id DESC`,
    )
    .all(userId) as unknown as MemoryRow[];
  const inc = db
    .prepare(
      `SELECT ir.release_id, i.id, i.external_ref, i.title, i.severity, ir.relation, i.started_at, i.customer_impact_minutes, i.summary
       FROM incident_releases ir JOIN incidents i ON i.id = ir.incident_id WHERE i.user_id = ? ORDER BY i.started_at`,
    )
    .all(userId) as unknown as { release_id: number; id: number; external_ref: string; title: string; severity: Severity; relation: IncidentRelation; started_at: string; customer_impact_minutes: number | null; summary: string | null }[];
  return rows.map((r) => ({
    releaseId: r.release_id,
    repositoryId: r.repository_id,
    service: r.service,
    tag: r.tag,
    publishedAt: r.published_at,
    decision: { riskScore: r.decision_risk_score, riskLevel: r.decision_risk_level, confidence: r.decision_confidence, recommendation: r.decision_recommendation, engineVersion: r.decision_engine_version, summary: r.decision_summary },
    features: JSON.parse(r.features) as ReleaseFeatures,
    outcome: r.o_status ? ({ status: r.o_status as OutcomeStatus, source: r.o_source as Outcome["source"], confidence: r.o_confidence ?? 0, evidence: JSON.parse(r.o_evidence ?? "[]"), notes: r.o_notes, deployedAt: r.o_deployed_at, recordedAt: r.o_recorded_at ?? undefined }) : null,
    incidents: inc.filter((i) => i.release_id === r.release_id).map((i): IncidentLink => ({ id: i.id, externalRef: i.external_ref, title: i.title, severity: i.severity, relation: i.relation, startedAt: i.started_at, customerImpactMinutes: i.customer_impact_minutes, summary: i.summary })),
  }));
}

export function getMemory(db: DatabaseSync, userId: number, releaseId: number) {
  return listMemory(db, userId).find((m) => m.releaseId === releaseId) ?? null;
}

/** Similar past releases for a stored release (only releases published before it: "what did we learn"). */
export function similarForRelease(db: DatabaseSync, userId: number, releaseId: number, limit = 5): SimilarityResult | null {
  const memory = listMemory(db, userId);
  const target = memory.find((m) => m.releaseId === releaseId);
  if (!target) return null;
  return similarForFeatures(target.features, memory, { tag: target.tag, excludeReleaseId: releaseId, before: target.publishedAt, limit, origin: "github" });
}

export function similarForFeatures(features: ReleaseFeatures, memory: MemoryEntry[], o: { tag?: string; excludeReleaseId?: number | string; before?: string; limit?: number; origin: "github" | "demo" }): SimilarityResult {
  const similar = findSimilar(features, memory, { limit: o.limit ?? 5, excludeReleaseId: o.excludeReleaseId, before: o.before });
  return { origin: o.origin, target: { service: features.service, tag: o.tag }, similar, insight: historicalInsight(similar, memory) };
}

/** Side-by-side comparison of two remembered releases. */
export function compareReleases(db: DatabaseSync, userId: number, a: number, b: number) {
  const memory = listMemory(db, userId);
  const A = memory.find((m) => m.releaseId === a);
  const B = memory.find((m) => m.releaseId === b);
  if (!A || !B) return null;
  const c = compareFeatures(A.features, B.features);
  return { a: A, b: B, similarity: c.similarity, sharedTraits: c.shared, differences: c.diffs, components: c.components };
}
