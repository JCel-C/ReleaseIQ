import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../db";
import { assessRelease } from "./assess";
import { renderMarkdown, type RiskNarrative } from "./narrative";
import { captureMemory, inferRepositoryOutcomes } from "../memory/store";
import { buildContext, listReleaseTimeline } from "./context";
import { canonicalJson, sha256 } from "../delivery/evidence";
import { ENGINE_VERSION, type Assessment, type Dimension, type Explanation } from "./types";

/** Persist one assessment (replaces the previous one for that release, explanations included). */
export function saveAssessment(db: DatabaseSync, repositoryId: number, a: Assessment): number {
  return transaction(db, () => {
    db.prepare(`DELETE FROM release_assessments WHERE release_id = ?`).run(a.releaseId);
    const res = db
      .prepare(
        `INSERT INTO release_assessments (release_id, repository_id, engine_version, input_hash,
          risk_score, risk_level, confidence_score, confidence_level,
          business_impact_score, business_impact_level, business_impact_summary,
          technical_impact_score, technical_impact_level, technical_impact_summary,
          blast_radius_score, blast_radius_level, blast_radius_summary, blast_radius_components,
          rollback_score, rollback_level, rollback_summary, rollback_strategy,
          recommendation, recommendation_summary, conditions, risk_summary, confidence_summary, release_summary,
          signals, attributed_pulls, attributed_commits)
         VALUES (?,?,?,?, ?,?,?,?, ?,?,?, ?,?,?, ?,?,?,?, ?,?,?,?, ?,?,?,?,?,?, ?,?,?)`,
      )
      .run(
        a.releaseId, repositoryId, a.engineVersion, a.inputHash,
        a.risk.score, a.risk.level, a.confidence.score, a.confidence.level,
        a.businessImpact.score, a.businessImpact.level, a.businessImpact.summary,
        a.technicalImpact.score, a.technicalImpact.level, a.technicalImpact.summary,
        a.blastRadius.score, a.blastRadius.level, a.blastRadius.summary, JSON.stringify(a.blastRadius.components),
        a.rollback.score, a.rollback.level, a.rollback.summary, a.rollback.strategy,
        a.recommendation.decision, a.recommendation.summary, JSON.stringify(a.recommendation.conditions), a.risk.summary, a.confidence.summary, a.summary,
        JSON.stringify(a.signals), JSON.stringify(a.attributed.pulls), JSON.stringify(a.attributed.commits),
      );
    const id = Number(res.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO assessment_explanations (assessment_id, dimension, rule_key, label, points, max_points, rationale, evidence, position) VALUES (?,?,?,?,?,?,?,?,?)`,
    );
    a.explanations.forEach((e, i) => ins.run(id, e.dimension, e.key, e.label, e.points, e.maxPoints, e.rationale, JSON.stringify(e.evidence), i));
    db.prepare(`INSERT INTO assessment_narratives (assessment_id, narrative_version, content) VALUES (?, ?, ?)`).run(id, a.narrative.version, JSON.stringify(a.narrative));
    const doc = canonicalJson(a, 0);
    db.prepare(`INSERT INTO assessment_documents (assessment_id, engine_version, input_hash, content_sha256, content) VALUES (?,?,?,?,?)`).run(id, a.engineVersion, a.inputHash, sha256(doc), doc);
    return id;
  });
}

export interface AssessRepoResult {
  assessed: number;
  unchanged: number;
  outcomesInferred?: number;
  releases: { releaseId: number; tag: string; risk: number; recommendation: string; changed: boolean }[];
}

/**
 * Assess every release of a repository in chronological order.
 * Skips releases whose input hash and engine version match the stored assessment.
 */
export function assessRepository(db: DatabaseSync, repositoryId: number, opts: { force?: boolean } = {}): AssessRepoResult {
  const timeline = listReleaseTimeline(db, repositoryId);
  const service = ((db.prepare(`SELECT name FROM repositories WHERE id = ?`).get(repositoryId) as unknown as { name: string } | undefined)?.name ?? "unknown").toLowerCase();
  const existing = new Map(
    (db.prepare(`SELECT release_id, input_hash, engine_version FROM release_assessments WHERE repository_id = ?`).all(repositoryId) as unknown as { release_id: number; input_hash: string; engine_version: string }[]).map((r) => [r.release_id, r]),
  );
  const out: AssessRepoResult = { assessed: 0, unchanged: 0, releases: [] };
  for (const rel of timeline) {
    const a = assessRelease(buildContext(db, repositoryId, rel.id, timeline));
    const prev = existing.get(rel.id);
    const same = !opts.force && prev?.input_hash === a.inputHash && prev.engine_version === ENGINE_VERSION;
    if (same) out.unchanged++;
    else {
      saveAssessment(db, repositoryId, a);
      out.assessed++;
    }
    out.releases.push({ releaseId: rel.id, tag: rel.tagName, risk: a.risk.score, recommendation: a.recommendation.decision, changed: !same });
    // Release Memory: decision snapshot (first time) + fingerprint (kept current)
    captureMemory(db, repositoryId, service, rel.publishedAt, a);
  }
  out.outcomesInferred = inferRepositoryOutcomes(db, repositoryId);
  return out;
}

// ----------------------------------------------------------------- reads

export interface AssessmentListItem {
  release_id: number;
  tag_name: string;
  published_at: string | null;
  risk_score: number;
  risk_level: string;
  confidence_score: number;
  confidence_level: string;
  business_impact_level: string;
  technical_impact_level: string;
  blast_radius_level: string;
  rollback_level: string;
  recommendation: string;
  release_summary: string;
  engine_version: string;
  assessed_at: string;
}

export function listAssessments(db: DatabaseSync, repositoryId: number): AssessmentListItem[] {
  return db
    .prepare(
      `SELECT a.release_id, r.tag_name, COALESCE(r.published_at, r.created_at) AS published_at, a.risk_score, a.risk_level,
              a.confidence_score, a.confidence_level, a.business_impact_level, a.technical_impact_level, a.blast_radius_level,
              a.rollback_level, a.recommendation, a.release_summary, a.engine_version, a.assessed_at
       FROM release_assessments a JOIN releases r ON r.id = a.release_id
       WHERE a.repository_id = ? ORDER BY published_at DESC, a.release_id DESC`,
    )
    .all(repositoryId) as unknown as AssessmentListItem[];
}

/** Full assessment for one release, with explanations grouped by dimension. */
export function getAssessment(db: DatabaseSync, repositoryId: number, releaseId: number) {
  const row = db
    .prepare(`SELECT a.*, r.tag_name FROM release_assessments a JOIN releases r ON r.id = a.release_id WHERE a.repository_id = ? AND a.release_id = ?`)
    .get(repositoryId, releaseId) as unknown as Record<string, string | number> | undefined;
  if (!row) return null;
  const explanations = (
    db.prepare(`SELECT dimension, rule_key, label, points, max_points, rationale, evidence FROM assessment_explanations WHERE assessment_id = ? ORDER BY position`).all(row.id as number) as unknown as {
      dimension: Dimension;
      rule_key: string;
      label: string;
      points: number;
      max_points: number | null;
      rationale: string;
      evidence: string;
    }[]
  ).map((e): Explanation => ({ dimension: e.dimension, key: e.rule_key, label: e.label, points: e.points, maxPoints: e.max_points, rationale: e.rationale, evidence: JSON.parse(e.evidence) }));
  const by = (d: Dimension) => explanations.filter((e) => e.dimension === d);
  const narrativeRow = db.prepare(`SELECT content FROM assessment_narratives WHERE assessment_id = ?`).get(row.id as number) as unknown as { content: string } | undefined;
  const narrative = narrativeRow ? (JSON.parse(narrativeRow.content) as RiskNarrative) : null;
  const j = (k: string) => JSON.parse(String(row[k]));
  return {
    releaseId: releaseId,
    tagName: row.tag_name as string,
    engineVersion: row.engine_version as string,
    inputHash: row.input_hash as string,
    assessedAt: row.assessed_at as string,
    summary: row.release_summary as string,
    risk: { score: row.risk_score, level: row.risk_level, summary: row.risk_summary, explanations: by("risk") },
    confidence: { score: row.confidence_score, level: row.confidence_level, summary: row.confidence_summary, explanations: by("confidence") },
    businessImpact: { score: row.business_impact_score, level: row.business_impact_level, summary: row.business_impact_summary, explanations: by("business_impact") },
    technicalImpact: { score: row.technical_impact_score, level: row.technical_impact_level, summary: row.technical_impact_summary, explanations: by("technical_impact") },
    blastRadius: { score: row.blast_radius_score, level: row.blast_radius_level, summary: row.blast_radius_summary, components: j("blast_radius_components"), explanations: by("blast_radius") },
    rollback: { score: row.rollback_score, level: row.rollback_level, summary: row.rollback_summary, strategy: row.rollback_strategy, explanations: by("rollback") },
    recommendation: { decision: row.recommendation, summary: row.recommendation_summary, conditions: j("conditions"), explanations: by("recommendation") },
    signals: j("signals"),
    attributed: { pulls: j("attributed_pulls"), commits: j("attributed_commits") },
    narrative,
  };
}

/** Markdown export of an assessment's narrative (evidence pack / change record). Null if not assessed. */
export function getAssessmentMarkdown(db: DatabaseSync, repositoryId: number, releaseId: number): string | null {
  const a = getAssessment(db, repositoryId, releaseId);
  if (!a?.narrative) return null;
  const repo = db.prepare(`SELECT full_name FROM repositories WHERE id = ?`).get(repositoryId) as unknown as { full_name: string };
  return renderMarkdown(a.narrative, { repository: repo.full_name, tag: a.tagName, engineVersion: a.engineVersion, inputHash: a.inputHash, assessedAt: `${a.assessedAt} UTC` });
}

export interface AssessmentDocument {
  assessment: Assessment;
  contentSha256: string;
  createdAt: string;
  repository: string;
}

/**
 * Load the stored assessment document (the source of truth for every delivery format).
 * If the release was never assessed, or was assessed before documents existed, assess it now.
 * The stored content is checked against its hash before use.
 */
export function loadAssessmentDocument(db: DatabaseSync, repositoryId: number, releaseId: number): AssessmentDocument | null {
  const read = () =>
    db
      .prepare(
        `SELECT d.content, d.content_sha256, d.created_at, r.full_name FROM assessment_documents d
         JOIN release_assessments a ON a.id = d.assessment_id JOIN repositories r ON r.id = a.repository_id
         WHERE a.repository_id = ? AND a.release_id = ?`,
      )
      .get(repositoryId, releaseId) as unknown as { content: string; content_sha256: string; created_at: string; full_name: string } | undefined;
  let row = read();
  if (!row) {
    const exists = db.prepare(`SELECT 1 FROM releases WHERE id = ? AND repository_id = ?`).get(releaseId, repositoryId);
    if (!exists) return null;
    saveAssessment(db, repositoryId, assessRelease(buildContext(db, repositoryId, releaseId, listReleaseTimeline(db, repositoryId))));
    row = read();
    if (!row) return null;
  }
  if (sha256(row.content) !== row.content_sha256) throw new Error(`Assessment document for release ${releaseId} failed its integrity check`);
  return { assessment: JSON.parse(row.content) as Assessment, contentSha256: row.content_sha256, createdAt: row.created_at, repository: row.full_name };
}
