import { createHash } from "node:crypto";
import { buildNarrative } from "./narrative";
import { score } from "./scoring";
import { extractSignals, snapshot } from "./signals";
import { categoryById } from "./taxonomy";
import { ENGINE_VERSION, type Assessment, type ReleaseContext } from "./types";

/**
 * Pure function: ReleaseContext → Assessment. No clock, no randomness, no I/O.
 * The same inputs always give the same output, which inputHash proves.
 */
export function assessRelease(ctx: ReleaseContext): Assessment {
  const s = extractSignals(ctx);
  const sc = score(ctx, s);

  const bump = ctx.kind === "pull_request" ? "pull request" : { major: "major", minor: "minor", patch: "patch", prerelease: "pre-release", unknown: ctx.previous ? "non-semver" : "initial" }[s.semver.bump];
  const themes = Object.entries(s.categoryHits)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([id]) => categoryById[id].label.toLowerCase());
  const highlights = ctx.pulls
    .map((p) => ({ p, weight: Object.values(s.categoryHits).filter((ev) => ev.some((e) => e.ref === `#${p.number}`)).length }))
    .sort((a, b) => b.weight - a.weight || a.p.number - b.p.number)
    .slice(0, 3)
    .map(({ p }) => `#${p.number} ${p.title}`);

  const summary = [
    `${ctx.release.tagName} (${bump}${ctx.kind === "pull_request" ? "" : " release"}) ships ${ctx.pulls.length} merged PR${ctx.pulls.length === 1 ? "" : "s"} and ${ctx.commits.length} commit${ctx.commits.length === 1 ? "" : "s"} from ${s.authors.length} author${s.authors.length === 1 ? "" : "s"}${s.daysSincePrevious !== null ? ` over ${s.daysSincePrevious} days since ${ctx.previous!.tagName}` : ""}.`,
    themes.length ? `Main themes: ${themes.join(", ")}.` : "No high-risk change themes detected.",
    highlights.length ? `Highlights: ${highlights.join("; ")}.` : "",
    `Risk ${sc.risk.score}/100 (${sc.risk.level}), confidence ${sc.confidence.score}/100. Recommendation: ${sc.recommendation.decision}.`,
  ]
    .filter(Boolean)
    .join(" ");

  const inputHash = hashInputs(ctx);
  const narrative = buildNarrative(ctx, s, sc);
  narrative.auditNarrative.reproducibility = `Reproducibility: engine v${ENGINE_VERSION}, narrative v${narrative.version}, input hash sha256:${inputHash}. Re-running the engine on the same imported data gives an identical assessment.`;

  return {
    engineVersion: ENGINE_VERSION,
    inputHash,
    narrative,
    releaseId: ctx.release.id,
    tagName: ctx.release.tagName,
    ...sc,
    summary,
    signals: snapshot(ctx, s),
    attributed: { pulls: ctx.pulls.map((p) => p.number), commits: ctx.commits.map((c) => c.sha) },
  };
}

/** Canonical hash of everything that influences the result (plus engine version). */
export function hashInputs(ctx: ReleaseContext): string {
  const canonical = JSON.stringify({
    v: ENGINE_VERSION,
    release: ctx.release,
    previous: ctx.previous && { tag: ctx.previous.tagName, at: ctx.previous.publishedAt, draft: ctx.previous.draft },
    window: ctx.window,
    pulls: ctx.pulls.map((p) => [p.number, p.title, p.body, p.labels, p.author, p.headRef, p.baseRef, p.mergeCommitSha, p.createdAt, p.mergedAt]),
    commits: ctx.commits.map((c) => [c.sha, c.message, c.author, c.committedAt, c.parentCount]),
    priorAuthors: [...ctx.priorAuthors].sort(),
    oldest: ctx.oldestImportedCommitAt,
    ...(ctx.kind ? { kind: ctx.kind } : {}),
    ...(ctx.linkedShas ? { linkedShas: [...ctx.linkedShas].sort() } : {}),
    ...(ctx.tests?.suites.length ? { tests: ctx.tests.suites.map((t) => [t.suite, t.sha, t.tests, t.failed, t.skipped, t.lineCoverage, t.branchCoverage, t.failing.map((f) => [f.classname, f.name])]) } : {}),
  });
  return createHash("sha256").update(canonical).digest("hex");
}
