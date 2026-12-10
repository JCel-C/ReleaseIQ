import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { TestEvidence, TestSuiteEvidence } from "../engine/types";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { testTotals } from "../engine/signals";
import { FORMATS, parseReport, pctOf, ReportError, type FailingTest, type ReportFormat } from "./parse";
import type { ChangeTests } from "./types";

/**
 * Test results and coverage uploaded from CI. A pipeline step sends each report file with an upload
 * token (Connectors page); Release Steward stores the numbers (never the file) against the commit, and the
 * engine reads the latest results for a change's commits (lib/engine/context.ts, assessPrCandidate).
 */

export const TOKEN_PREFIX = "riq_up_";
export const MAX_REPORT_BYTES = 10 * 1024 * 1024;
const MAX_TOKENS = 20;

export class UploadError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// ------------------------------------------------------------------ upload tokens

export interface UploadTokenRow {
  id: number;
  name: string;
  hint: string;
  created_by: string;
  created_at: string;
  last_used_at: string | null;
}

export function listUploadTokens(db: DatabaseSync, userId: number): UploadTokenRow[] {
  return db.prepare(`SELECT id, name, hint, created_by, created_at, last_used_at FROM upload_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY id DESC`).all(userId) as unknown as UploadTokenRow[];
}

/** A new token; the value is returned once and only its hash is kept. */
export function createUploadToken(db: DatabaseSync, userId: number, actor: string, name: string, now = new Date()): { token: string; row: UploadTokenRow } {
  const label = (name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!label) throw new UploadError("Give the token a name, such as the pipeline that uses it.");
  if (listUploadTokens(db, userId).length >= MAX_TOKENS) throw new UploadError(`At most ${MAX_TOKENS} upload tokens. Revoke one you no longer use.`);
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const r = db.prepare(`INSERT INTO upload_tokens (user_id, name, token_hash, hint, created_by, created_at) VALUES (?,?,?,?,?,?)`).run(userId, label, sha256(token), token.slice(-4), actor, now.toISOString());
  audit(db, { userId, actor, action: "tests.token.created", summary: `Test upload token "${label}" created`, at: now.toISOString() });
  return { token, row: { id: Number(r.lastInsertRowid), name: label, hint: token.slice(-4), created_by: actor, created_at: now.toISOString(), last_used_at: null } };
}

export function revokeUploadToken(db: DatabaseSync, userId: number, actor: string, id: number, now = new Date()): boolean {
  const row = db.prepare(`SELECT name FROM upload_tokens WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).get(id, userId) as { name: string } | undefined;
  if (!row) return false;
  db.prepare(`UPDATE upload_tokens SET revoked_at = ?, revoked_by = ? WHERE id = ?`).run(now.toISOString(), actor, id);
  audit(db, { userId, actor, action: "tests.token.revoked", summary: `Test upload token "${row.name}" revoked`, at: now.toISOString() });
  return true;
}

/** The workspace an upload token belongs to, or null. */
export function authenticateUpload(db: DatabaseSync, authorization: string | null): { userId: number; tokenId: number; name: string } | null {
  const token = (authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return null;
  const row = db.prepare(`SELECT id, user_id, name FROM upload_tokens WHERE token_hash = ? AND revoked_at IS NULL`).get(sha256(token)) as { id: number; user_id: number; name: string } | undefined;
  return row ? { userId: row.user_id, tokenId: row.id, name: row.name } : null;
}

// ------------------------------------------------------------------ ingest

export interface UploadInput {
  repository: string; // owner/name
  sha: string;
  suite?: string | null;
  format?: string | null;
  runUrl?: string | null;
  body: string;
}

export interface UploadResult {
  id: number;
  repositoryId: number;
  repository: string;
  sha: string;
  suite: string;
  kind: "tests" | "coverage";
  format: ReportFormat;
  tests: number | null;
  failed: number | null;
  skipped: number | null;
  lineCoverage: number | null;
  branchCoverage: number | null;
  /** Open PRs whose latest commit this is: re-score them. */
  prNumbers: number[];
}

export function ingestReport(db: DatabaseSync, auth: { userId: number; tokenId: number; name: string }, input: UploadInput, now = new Date()): UploadResult {
  const repoName = (input.repository ?? "").trim().toLowerCase();
  const repo = db.prepare(`SELECT id, full_name FROM repositories WHERE user_id = ? AND lower(full_name) = ?`).get(auth.userId, repoName) as { id: number; full_name: string } | undefined;
  if (!repo) throw new UploadError(`Repository "${input.repository}" isn't connected to this organisation in Release Steward.`, 404);
  const sha = (input.sha ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) throw new UploadError("sha must be the full commit SHA (40 hex characters). On pull requests, send the PR's head commit, not GitHub's merge ref.");
  const suite = (input.suite ?? "").trim().slice(0, 60) || "default";
  if (!/^[\w .:/@+-]+$/.test(suite)) throw new UploadError("suite may contain letters, numbers, spaces and . : / @ + - _");
  const format = (input.format ?? "auto").trim().toLowerCase();
  if (format !== "auto" && !FORMATS.includes(format as ReportFormat)) throw new UploadError(`format must be auto or one of ${FORMATS.join(", ")}.`);
  const runUrl = input.runUrl && /^https:\/\/[^\s]{1,500}$/.test(input.runUrl) ? input.runUrl : null;
  if (!input.body?.trim()) throw new UploadError("The report is empty. Send the file as the request body.");
  if (Buffer.byteLength(input.body) > MAX_REPORT_BYTES) throw new UploadError("The report is larger than 10 MB.", 413);

  let parsed;
  try {
    parsed = parseReport(input.body, format as ReportFormat | "auto");
  } catch (e) {
    if (e instanceof ReportError) throw new UploadError(e.message, 422);
    throw e;
  }
  const t = parsed.kind === "tests" ? parsed.run : null;
  const c = parsed.kind === "coverage" ? parsed.coverage : null;
  if (t && t.tests === 0) throw new UploadError("The JUnit report has no tests in it.", 422);
  if (c && !c.lines && !c.branches) throw new UploadError("The coverage report has no line or branch totals.", 422);

  db.prepare(
    `INSERT INTO test_reports (user_id, repository_id, commit_sha, suite, kind, format, tests, failed, skipped, duration_ms, lines_covered, lines_total, branches_covered, branches_total, failing, run_url, token_id, received_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(repository_id, commit_sha, suite, kind) DO UPDATE SET format = excluded.format, tests = excluded.tests, failed = excluded.failed, skipped = excluded.skipped,
       duration_ms = excluded.duration_ms, lines_covered = excluded.lines_covered, lines_total = excluded.lines_total, branches_covered = excluded.branches_covered,
       branches_total = excluded.branches_total, failing = excluded.failing, run_url = excluded.run_url, token_id = excluded.token_id, received_at = excluded.received_at`,
  ).run(
    auth.userId, repo.id, sha, suite, parsed.kind, parsed.format,
    t?.tests ?? null, t?.failed ?? null, t?.skipped ?? null, t?.durationMs ?? null,
    c?.lines?.covered ?? null, c?.lines?.total ?? null, c?.branches?.covered ?? null, c?.branches?.total ?? null,
    JSON.stringify(t?.failing ?? []), runUrl, auth.tokenId, now.toISOString(),
  );
  const id = (db.prepare(`SELECT id FROM test_reports WHERE repository_id = ? AND commit_sha = ? AND suite = ? AND kind = ?`).get(repo.id, sha, suite, parsed.kind) as { id: number }).id;
  db.prepare(`UPDATE upload_tokens SET last_used_at = ? WHERE id = ?`).run(now.toISOString(), auth.tokenId);

  const lineCoverage = pctOf(c?.lines ?? null);
  const branchCoverage = pctOf(c?.branches ?? null);
  const what = t ? `${t.tests} tests, ${t.failed} failed` : `line coverage ${lineCoverage ?? "n/a"}%`;
  audit(db, { userId: auth.userId, actor: `ci:${auth.name}`, action: "tests.uploaded", repositoryId: repo.id, subject: `${repo.full_name}@${sha.slice(0, 7)}`, summary: `${parsed.kind === "tests" ? "Test results" : "Coverage"} uploaded for ${repo.full_name}@${sha.slice(0, 7)} (${suite}): ${what}`, details: { suite, format: parsed.format, runUrl }, at: now.toISOString() });
  publish({ userId: auth.userId, repositoryId: repo.id, repository: repo.full_name, type: "webhook.received", title: `${parsed.kind === "tests" ? "Test results" : "Coverage"} received for ${sha.slice(0, 7)}`, detail: `${suite}: ${what}` });

  const prNumbers = (db.prepare(`SELECT number FROM pr_assessments WHERE repository_id = ? AND state = 'open' AND lower(head_sha) = ?`).all(repo.id, sha) as { number: number }[]).map((r) => r.number);
  return { id, repositoryId: repo.id, repository: repo.full_name, sha, suite, kind: parsed.kind, format: parsed.format, tests: t?.tests ?? null, failed: t?.failed ?? null, skipped: t?.skipped ?? null, lineCoverage, branchCoverage, prNumbers };
}

// ------------------------------------------------------------------ reads

interface ReportRow {
  commit_sha: string;
  suite: string;
  kind: "tests" | "coverage";
  format: ReportFormat;
  tests: number | null;
  failed: number | null;
  skipped: number | null;
  duration_ms: number | null;
  lines_covered: number | null;
  lines_total: number | null;
  branches_covered: number | null;
  branches_total: number | null;
  failing: string;
  run_url: string | null;
  received_at: string;
}

export interface SuiteDetail extends TestSuiteEvidence {
  durationMs: number | null;
  runUrl: string | null;
  receivedAt: string;
  formats: ReportFormat[];
  failingDetail: FailingTest[];
}

/**
 * The latest results per suite for a change: for each suite, the newest commit (in `shas`, oldest
 * first) that has a report, with its tests and coverage combined. Undefined when nothing was uploaded.
 */
export function suitesFor(db: DatabaseSync, repositoryId: number, shas: string[]): SuiteDetail[] {
  const wanted = [...new Set(shas.map((s) => s.toLowerCase()))];
  if (!wanted.length) return [];
  const rows: ReportRow[] = [];
  for (let i = 0; i < wanted.length; i += 400) {
    const chunk = wanted.slice(i, i + 400);
    rows.push(...(db.prepare(`SELECT * FROM test_reports WHERE repository_id = ? AND commit_sha IN (${chunk.map(() => "?").join(",")})`).all(repositoryId, ...chunk) as unknown as ReportRow[]));
  }
  if (!rows.length) return [];
  const order = new Map(wanted.map((s, i) => [s, i]));
  const bySuite = new Map<string, ReportRow[]>();
  for (const r of rows) bySuite.set(r.suite, [...(bySuite.get(r.suite) ?? []), r]);
  const out: SuiteDetail[] = [];
  for (const [suite, rs] of [...bySuite].sort((a, b) => a[0].localeCompare(b[0]))) {
    const newest = Math.max(...rs.map((r) => order.get(r.commit_sha) ?? -1));
    const at = rs.filter((r) => (order.get(r.commit_sha) ?? -1) === newest);
    const t = at.find((r) => r.kind === "tests");
    const c = at.find((r) => r.kind === "coverage");
    const failingDetail = t ? (JSON.parse(t.failing) as FailingTest[]) : [];
    out.push({
      suite,
      sha: at[0].commit_sha,
      tests: t?.tests ?? null,
      failed: t?.failed ?? null,
      skipped: t?.skipped ?? null,
      lineCoverage: c ? pctOf(c.lines_total ? { covered: c.lines_covered ?? 0, total: c.lines_total } : null) : null,
      branchCoverage: c ? pctOf(c.branches_total ? { covered: c.branches_covered ?? 0, total: c.branches_total } : null) : null,
      failing: failingDetail.map((f) => ({ name: f.name, classname: f.classname })),
      durationMs: t?.duration_ms ?? null,
      runUrl: t?.run_url ?? c?.run_url ?? null,
      receivedAt: at.map((r) => r.received_at).sort().at(-1)!,
      formats: at.map((r) => r.format),
      failingDetail,
    });
  }
  return out;
}

/** What the engine gets: the same suites without the display-only fields. */
export function testEvidenceFor(db: DatabaseSync, repositoryId: number, shas: string[]): TestEvidence | undefined {
  const suites = suitesFor(db, repositoryId, shas);
  if (!suites.length) return undefined;
  return { suites: suites.map((s) => ({ suite: s.suite, sha: s.sha, tests: s.tests, failed: s.failed, skipped: s.skipped, lineCoverage: s.lineCoverage, branchCoverage: s.branchCoverage, failing: s.failing })) };
}

/** For Release Details and AI Analysis: the results for a change's commits (lib/pipelines subjectShas). */
export function changeTests(db: DatabaseSync, repositoryId: number, shas: string[]): ChangeTests {
  const suites = suitesFor(db, repositoryId, shas);
  return {
    suites: suites.map((x) => ({ suite: x.suite, sha: x.sha, tests: x.tests, failed: x.failed, skipped: x.skipped, lineCoverage: x.lineCoverage, branchCoverage: x.branchCoverage, durationMs: x.durationMs, runUrl: x.runUrl, receivedAt: x.receivedAt, formats: x.formats, failing: x.failingDetail })),
    totals: testTotals(testEvidenceFor(db, repositoryId, shas)),
    commits: new Set(shas).size,
  };
}

export interface RecentUpload {
  repository: string;
  sha: string;
  suite: string;
  kind: "tests" | "coverage";
  format: ReportFormat;
  summary: string;
  receivedAt: string;
}

export function recentUploads(db: DatabaseSync, userId: number, limit = 10): RecentUpload[] {
  const rows = db
    .prepare(`SELECT t.*, r.full_name FROM test_reports t JOIN repositories r ON r.id = t.repository_id WHERE t.user_id = ? ORDER BY t.received_at DESC, t.id DESC LIMIT ?`)
    .all(userId, limit) as unknown as (ReportRow & { full_name: string })[];
  return rows.map((r) => ({
    repository: r.full_name,
    sha: r.commit_sha,
    suite: r.suite,
    kind: r.kind,
    format: r.format,
    summary: r.kind === "tests" ? `${r.tests} tests, ${r.failed} failed${r.skipped ? `, ${r.skipped} skipped` : ""}` : `line coverage ${pctOf(r.lines_total ? { covered: r.lines_covered ?? 0, total: r.lines_total } : null) ?? "n/a"}%`,
    receivedAt: r.received_at,
  }));
}
