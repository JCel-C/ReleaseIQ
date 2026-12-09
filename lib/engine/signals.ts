import { CATEGORIES, cleanText, conventionalScope, countMatches, MARKERS } from "./taxonomy";
import type { Evidence, ReleaseContext, SignalSnapshot, TestEvidence, TestTotals } from "./types";

/** A unit of change: a merged PR, or a commit that isn't part of an attributed PR. */
export interface ChangeUnit {
  kind: "pull" | "commit";
  ref: string;
  title: string;
  /** Everything known about the change (cleaned of trailers / URLs). Used for markers. */
  text: string;
  /** What the change *is*: title, labels, branch, commit messages. A match here counts. */
  primary: string;
  /** Free-text description. A category counts from here only when mentioned at least twice. */
  body: string;
  author: string | null;
}

export interface Signals {
  units: ChangeUnit[];
  categoryHits: Record<string, Evidence[]>;
  breaking: Evidence[];
  reverts: Evidence[];
  hotfixes: Evidence[];
  flagged: Evidence[];
  tests: Evidence[];
  destructive: Evidence[];
  unlinkedCommits: Evidence[];
  fastMerged: Evidence[];
  undocumented: Evidence[];
  firstTimeAuthors: string[];
  authors: string[];
  linkedCommitShas: string[];
  scopes: string[];
  semver: { bump: SignalSnapshot["semverBump"]; from: string | null; to: string };
  daysSincePrevious: number | null;
  weekday: number;
  hourUtc: number;
  windowCovered: boolean;
  docsOnlyUnits: number;
}

const ev = (u: ChangeUnit): Evidence => ({ kind: u.kind, ref: u.ref, title: u.title });
const firstLine = (s: string) => s.split("\n")[0].trim().slice(0, 160);

function parseSemver(tag: string) {
  const m = tag.match(/(\d+)\.(\d+)(?:\.(\d+))?(?:[-+]([0-9A-Za-z.-]+))?/);
  return m ? { major: +m[1], minor: +m[2], patch: +(m[3] ?? 0), pre: m[4] ?? null } : null;
}

export function semverBump(from: string | null, to: string, prerelease: boolean): SignalSnapshot["semverBump"] {
  const b = parseSemver(to);
  if (prerelease || b?.pre) return "prerelease";
  const a = from ? parseSemver(from) : null;
  if (!a || !b) return "unknown"; // first release or non-semver tags
  if (b.major !== a.major) return "major";
  if (b.minor !== a.minor) return "minor";
  return "patch";
}

export function extractSignals(ctx: ReleaseContext): Signals {
  const prNumbers = new Set(ctx.pulls.map((p) => p.number));
  const mergeShas = new Set(ctx.pulls.map((p) => p.mergeCommitSha).filter((s): s is string => !!s));

  const linked: string[] = [];
  // Reviewing an open PR: its own commits describe the work too (e.g. "test: …"), so they join the PR's primary text.
  const prCommitText = ctx.kind === "pull_request" ? cleanText(ctx.commits.map((c) => c.message).join("\n")).slice(0, 4000) : "";
  const units: ChangeUnit[] = ctx.pulls.map((p) => {
    const primary = [p.title, p.labels.join(" "), (p.headRef ?? "").replace(/[/_-]/g, " "), prCommitText].join("\n");
    const body = cleanText((p.body ?? "").slice(0, 4000));
    return { kind: "pull", ref: `#${p.number}`, title: p.title, text: `${primary}\n${body}`, primary, body, author: p.author };
  });

  const unlinkedCommits: Evidence[] = [];
  for (const c of ctx.commits) {
    const subject = firstLine(c.message);
    if (MARKERS.mergeNoise.test(subject)) continue; // "Merge branch 'main' into …"
    const refNums = [...c.message.matchAll(/\(#(\d+)\)|Merge pull request #(\d+)/g)].map((m) => Number(m[1] ?? m[2]));
    const isLinked = mergeShas.has(c.sha) || refNums.some((n) => prNumbers.has(n)) || (ctx.linkedShas?.includes(c.sha) ?? false);
    if (isLinked) {
      linked.push(c.sha);
      continue;
    }
    const msg = cleanText(c.message.slice(0, 4000));
    const u: ChangeUnit = { kind: "commit", ref: c.sha.slice(0, 7), title: subject, text: msg, primary: msg, body: "", author: c.author };
    units.push(u);
    // Only count as "unreviewed" when the repo actually uses PRs in this window (or merge commits are absent).
    unlinkedCommits.push(ev(u));
  }

  const categoryHits: Record<string, Evidence[]> = {};
  const pick = (re: RegExp) => units.filter((u) => re.test(u.text)).map(ev);
  // Docs/style-only changes mention topics but don't change behaviour, so they're excluded from risk categories.
  const codeUnits = units.filter((u) => !MARKERS.docsOnly.test(u.title));
  for (const cat of CATEGORIES) {
    // A passing mention in a description ("…uses the GitHub API") isn't a change to that area; two or more is.
    const hits = codeUnits.filter((u) => cat.pattern.test(u.primary) || countMatches(cat.pattern, u.body) >= 2).map(ev);
    if (hits.length) categoryHits[cat.id] = hits;
  }

  const authors = [...new Set([...ctx.pulls.map((p) => p.author), ...ctx.commits.map((c) => c.author)].filter((a): a is string => !!a))].sort();
  const firstTimeAuthors = ctx.previous ? authors.filter((a) => !ctx.priorAuthors.has(a)) : [];

  // Review time only makes sense once a PR is merged; skip it when reviewing an open PR.
  const fastMerged = ctx.kind === "pull_request" ? [] : ctx.pulls
    .filter((p) => new Date(p.mergedAt).getTime() - new Date(p.createdAt).getTime() < 60 * 60 * 1000)
    .map((p) => ({ kind: "pull" as const, ref: `#${p.number}`, title: p.title }));
  const undocumented = ctx.pulls.filter((p) => (p.body ?? "").trim().length < 20).map((p) => ({ kind: "pull" as const, ref: `#${p.number}`, title: p.title }));

  const scopes = [...new Set(units.map((u) => conventionalScope(u.title)).filter((s): s is string => !!s))].sort();

  const published = new Date(ctx.release.publishedAt);
  const daysSincePrevious = ctx.previous ? Math.round(((published.getTime() - new Date(ctx.previous.publishedAt).getTime()) / 86400000) * 10) / 10 : null;
  const windowCovered = ctx.window.start !== null && ctx.oldestImportedCommitAt !== null && ctx.oldestImportedCommitAt <= ctx.window.start;

  return {
    units,
    categoryHits,
    breaking: pick(MARKERS.breaking),
    reverts: units.filter((u) => MARKERS.revert.test(u.title)).map(ev),
    hotfixes: pick(MARKERS.hotfix),
    flagged: pick(MARKERS.flag),
    tests: units.filter((u) => MARKERS.test.test(u.primary)).map(ev), // "41 tests pass" in prose is a claim, not a test change
    destructive: pick(MARKERS.destructive),
    unlinkedCommits,
    fastMerged,
    undocumented,
    firstTimeAuthors,
    authors,
    linkedCommitShas: linked,
    scopes,
    semver: { bump: semverBump(ctx.previous?.tagName ?? null, ctx.release.tagName, ctx.release.prerelease), from: ctx.previous?.tagName ?? null, to: ctx.release.tagName },
    daysSincePrevious,
    weekday: published.getUTCDay(),
    hourUtc: published.getUTCHours(),
    windowCovered,
    docsOnlyUnits: units.filter((u) => MARKERS.docsOnly.test(u.title)).length,
  };
}

export function snapshot(ctx: ReleaseContext, s: Signals): SignalSnapshot {
  return {
    pullCount: ctx.pulls.length,
    commitCount: ctx.commits.length,
    authorCount: s.authors.length,
    firstTimeAuthors: s.firstTimeAuthors.length,
    daysSincePrevious: s.daysSincePrevious,
    semverBump: s.semver.bump,
    categories: Object.fromEntries(Object.entries(s.categoryHits).map(([k, v]) => [k, v.length])),
    breakingChanges: s.breaking.length,
    reverts: s.reverts.length,
    hotfixes: s.hotfixes.length,
    unlinkedCommitRatio: ctx.commits.length ? round2(s.unlinkedCommits.length / Math.max(1, ctx.commits.length)) : 0,
    fastMergedPulls: s.fastMerged.length,
    undocumentedPullRatio: ctx.pulls.length ? round2(s.undocumented.length / ctx.pulls.length) : 0,
    flaggedChanges: s.flagged.length,
    testChanges: s.tests.length,
    scopes: s.scopes,
    publishedWeekday: s.weekday,
    publishedHourUtc: s.hourUtc,
    windowCovered: s.windowCovered,
    testResults: testTotals(ctx.tests),
  };
}

/** Totals across the uploaded suites; coverage is the average of the suites that reported it. */
export function testTotals(t: TestEvidence | undefined): TestTotals | null {
  if (!t || !t.suites.length) return null;
  const cov = t.suites.map((x) => x.lineCoverage).filter((x): x is number => x !== null);
  return {
    suites: t.suites.length,
    tests: t.suites.reduce((n, x) => n + (x.tests ?? 0), 0),
    failed: t.suites.reduce((n, x) => n + (x.failed ?? 0), 0),
    skipped: t.suites.reduce((n, x) => n + (x.skipped ?? 0), 0),
    lineCoverage: cov.length ? Math.round((cov.reduce((a, b) => a + b, 0) / cov.length) * 10) / 10 : null,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
