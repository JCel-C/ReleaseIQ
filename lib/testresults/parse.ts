/**
 * Test reports from CI, parsed without dependencies. Pure: text in, numbers out.
 *
 * Tests: JUnit XML (what almost every test runner can write: Jest/Vitest junit reporters, pytest
 * --junitxml, Maven Surefire/Gradle, go-junit-report, dotnet trx→junit, PHPUnit…).
 * Coverage: Cobertura XML (coverage.py, Istanbul, coverlet, gcovr), JaCoCo XML, LCOV, Istanbul json-summary.
 */

export type ReportFormat = "junit" | "cobertura" | "jacoco" | "lcov" | "istanbul";
export const FORMATS: ReportFormat[] = ["junit", "cobertura", "jacoco", "lcov", "istanbul"];

export interface FailingTest {
  name: string;
  classname: string | null;
  message: string | null;
}

export interface TestRun {
  tests: number;
  failed: number; // failures + errors
  skipped: number;
  durationMs: number | null;
  /** The first failures, for evidence. */
  failing: FailingTest[];
}

export interface Ratio {
  covered: number;
  total: number;
}

export interface CoverageRun {
  lines: Ratio | null;
  branches: Ratio | null;
}

export type Parsed = { kind: "tests"; format: "junit"; run: TestRun } | { kind: "coverage"; format: Exclude<ReportFormat, "junit">; coverage: CoverageRun };

export class ReportError extends Error {}

export const MAX_FAILING = 20;

// ------------------------------------------------------------------ XML (just enough)

interface Tag {
  name: string;
  attrs: Record<string, string>;
  close: boolean;
  selfClose: boolean;
  /** Text right after this tag, up to the next tag (failure messages). */
  text: string;
  depth: number;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()]));

function* tags(xml: string): Generator<Tag> {
  // Drop comments, CDATA (kept as text), declarations and processing instructions.
  const src = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t: string) => t.replace(/</g, "&lt;").replace(/>/g, "&gt;")).replace(/<\?[\s\S]*?\?>/g, "").replace(/<!DOCTYPE[^>]*>/gi, "");
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>([^<]*)/g;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const [, close, name, rawAttrs, self, text] = m;
    const attrs: Record<string, string> = {};
    for (const a of rawAttrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3] ?? "");
    if (close) depth--;
    yield { name: name.replace(/^.*:/, ""), attrs, close: !!close, selfClose: !!self, text: decode(text), depth };
    if (!close && !self) depth++;
  }
}

const num = (v: string | undefined) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? n : null;
};
const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? (t.length > n ? `${t.slice(0, n - 1)}…` : t) : null;
};

// ------------------------------------------------------------------ JUnit

export function parseJUnit(xml: string): TestRun {
  let tests = 0;
  let failed = 0;
  let skipped = 0;
  let duration = 0;
  let sawCase = false;
  const failing: FailingTest[] = [];
  const suiteTotals = { tests: 0, failed: 0, skipped: 0, time: 0, seen: false };
  let current: { name: string; classname: string | null; state: "pass" | "fail" | "skip"; message: string | null } | null = null;
  let suiteDepth = -1;

  const finish = () => {
    if (!current) return;
    tests++;
    if (current.state === "fail") {
      failed++;
      if (failing.length < MAX_FAILING) failing.push({ name: clip(current.name, 200) ?? "(unnamed)", classname: clip(current.classname, 200), message: clip(current.message, 300) });
    } else if (current.state === "skip") skipped++;
    current = null;
  };

  for (const t of tags(xml)) {
    if (t.name === "testsuite" && !t.close) {
      // Only outermost suites count towards the attribute totals (suites can nest).
      if (suiteDepth < 0 || t.depth <= suiteDepth) {
        suiteDepth = t.depth;
        suiteTotals.seen = true;
        suiteTotals.tests += num(t.attrs.tests) ?? 0;
        suiteTotals.failed += (num(t.attrs.failures) ?? 0) + (num(t.attrs.errors) ?? 0);
        suiteTotals.skipped += (num(t.attrs.skipped) ?? num(t.attrs.disabled) ?? 0);
        suiteTotals.time += num(t.attrs.time) ?? 0;
      }
    } else if (t.name === "testcase") {
      if (t.close) finish();
      else {
        finish();
        sawCase = true;
        current = { name: t.attrs.name ?? "", classname: t.attrs.classname ?? t.attrs.class ?? null, state: "pass", message: null };
        duration += num(t.attrs.time) ?? 0;
        if (t.selfClose) finish();
      }
    } else if (current && !t.close && (t.name === "failure" || t.name === "error")) {
      current.state = "fail";
      current.message ??= t.attrs.message || t.text || t.attrs.type || null;
    } else if (current && !t.close && t.name === "skipped" && current.state !== "fail") {
      current.state = "skip";
    }
  }
  finish();
  if (!sawCase && !suiteTotals.seen) throw new ReportError("No <testsuite> or <testcase> elements found. Is this a JUnit XML report?");
  if (!sawCase) return { tests: suiteTotals.tests, failed: suiteTotals.failed, skipped: suiteTotals.skipped, durationMs: Math.round(suiteTotals.time * 1000), failing };
  return { tests, failed, skipped, durationMs: Math.round((duration || suiteTotals.time) * 1000), failing };
}

// ------------------------------------------------------------------ coverage

const ratio = (covered: number | null, total: number | null): Ratio | null => (covered !== null && total !== null && total > 0 ? { covered: Math.max(0, Math.min(covered, total)), total } : null);

export function parseCobertura(xml: string): CoverageRun {
  for (const t of tags(xml)) {
    if (t.name !== "coverage" || t.close) continue;
    const a = t.attrs;
    // Counts when present (exact); otherwise the rates, scaled to a per-mille ratio.
    const lines = ratio(num(a["lines-covered"]), num(a["lines-valid"])) ?? (num(a["line-rate"]) !== null ? { covered: Math.round(num(a["line-rate"])! * 1000), total: 1000 } : null);
    const branches = ratio(num(a["branches-covered"]), num(a["branches-valid"])) ?? (num(a["branch-rate"]) !== null && num(a["branches-valid"]) !== 0 ? { covered: Math.round(num(a["branch-rate"])! * 1000), total: 1000 } : null);
    return { lines, branches };
  }
  throw new ReportError("No <coverage> element found. Is this a Cobertura XML report?");
}

export function parseJaCoCo(xml: string): CoverageRun {
  // The report-level <counter> elements are the direct children of <report>.
  let reportDepth = -1;
  const out: CoverageRun = { lines: null, branches: null };
  for (const t of tags(xml)) {
    if (t.name === "report" && !t.close) reportDepth = t.depth;
    else if (t.name === "counter" && !t.close && reportDepth >= 0 && t.depth === reportDepth + 1) {
      const missed = num(t.attrs.missed) ?? 0;
      const covered = num(t.attrs.covered) ?? 0;
      if (t.attrs.type === "LINE") out.lines = ratio(covered, covered + missed);
      if (t.attrs.type === "BRANCH") out.branches = ratio(covered, covered + missed);
    }
  }
  if (reportDepth < 0) throw new ReportError("No <report> element found. Is this a JaCoCo XML report?");
  return out;
}

export function parseLcov(text: string): CoverageRun {
  let lf = 0, lh = 0, brf = 0, brh = 0, records = 0;
  for (const line of text.split(/\r?\n/)) {
    const [k, v] = line.split(":", 2);
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    if (k === "LF") (lf += n), records++;
    else if (k === "LH") lh += n;
    else if (k === "BRF") brf += n;
    else if (k === "BRH") brh += n;
  }
  if (!records) throw new ReportError("No LF:/LH: records found. Is this an LCOV report?");
  return { lines: ratio(lh, lf), branches: ratio(brh, brf) };
}

export function parseIstanbul(text: string): CoverageRun {
  let j: { total?: { lines?: { covered?: number; total?: number }; branches?: { covered?: number; total?: number } } };
  try {
    j = JSON.parse(text);
  } catch {
    throw new ReportError("Not valid JSON. Is this an Istanbul coverage-summary.json?");
  }
  if (!j?.total?.lines) throw new ReportError('No "total.lines" found. Upload coverage-summary.json (Istanbul json-summary reporter).');
  return { lines: ratio(j.total.lines.covered ?? null, j.total.lines.total ?? null), branches: j.total.branches ? ratio(j.total.branches.covered ?? null, j.total.branches.total ?? null) : null };
}

/** Recognise the format from the content. */
export function detectFormat(text: string): ReportFormat | null {
  const head = text.slice(0, 4000).trimStart();
  if (head.startsWith("{")) return /"total"\s*:\s*\{[\s\S]*"lines"/.test(text.slice(0, 20000)) ? "istanbul" : null;
  if (/^(TN|SF):/m.test(head) && /^end_of_record/m.test(text)) return "lcov";
  if (/<testsuites?[\s>]/.test(head) || /<testcase[\s>]/.test(head)) return "junit";
  if (/<coverage[\s>]/.test(head) && /line-rate|lines-valid/.test(head)) return "cobertura";
  if (/<report[\s>]/.test(head) && /jacoco|<counter|<package|<sessioninfo/i.test(text.slice(0, 20000))) return "jacoco";
  return null;
}

export function parseReport(text: string, format: ReportFormat | "auto" = "auto"): Parsed {
  const f = format === "auto" ? detectFormat(text) : format;
  if (!f) throw new ReportError("Couldn't recognise the report. Supported: JUnit XML, Cobertura XML, JaCoCo XML, LCOV, Istanbul coverage-summary.json. Pass ?format= to say which.");
  switch (f) {
    case "junit":
      return { kind: "tests", format: f, run: parseJUnit(text) };
    case "cobertura":
      return { kind: "coverage", format: f, coverage: parseCobertura(text) };
    case "jacoco":
      return { kind: "coverage", format: f, coverage: parseJaCoCo(text) };
    case "lcov":
      return { kind: "coverage", format: f, coverage: parseLcov(text) };
    case "istanbul":
      return { kind: "coverage", format: f, coverage: parseIstanbul(text) };
  }
}

export const pctOf = (r: Ratio | null) => (r && r.total ? Math.round((r.covered / r.total) * 1000) / 10 : null);
