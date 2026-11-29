import { assessRelease } from "./assess";
import { renderMarkdown } from "./narrative";
import type { Assessment, ReleaseContext } from "./types";

/**
 * Pull-request mode: assess an open PR as a release candidate (used by the GitHub Action).
 * Pure: takes GitHub API payloads, returns a ReleaseContext / Markdown. No network here.
 */

export interface PrPayload {
  number: number;
  title: string;
  body: string | null;
  draft?: boolean;
  user: { login: string } | null;
  labels?: { name: string }[];
  head: { ref: string; sha: string };
  base: { ref: string };
  created_at: string;
  updated_at: string;
}
export interface CommitPayload {
  sha: string;
  commit: { message: string; author: { name: string; date: string } | null; committer: { date: string } | null };
  author: { login: string } | null;
  parents?: { sha: string }[];
}

export function buildPullRequestContext(input: {
  repository: { fullName: string; defaultBranch: string };
  pr: PrPayload;
  commits: CommitPayload[];
  latestRelease: { tag_name: string; name?: string | null; published_at: string | null; created_at: string } | null;
  priorCommits: CommitPayload[]; // recent commits on the base branch before the PR
}): ReleaseContext {
  const { pr } = input;
  const toCommit = (c: CommitPayload) => ({
    sha: c.sha,
    message: c.commit.message,
    author: c.author?.login ?? c.commit.author?.name ?? null,
    committedAt: c.commit.committer?.date ?? c.commit.author?.date ?? pr.updated_at,
    parentCount: c.parents?.length ?? 1,
  });
  const previous = input.latestRelease
    ? { id: 0, tagName: input.latestRelease.tag_name, name: input.latestRelease.name ?? null, body: null, draft: false, prerelease: false, publishedAt: input.latestRelease.published_at ?? input.latestRelease.created_at }
    : null;
  const commits = input.commits.map(toCommit).sort((a, b) => a.committedAt.localeCompare(b.committedAt) || a.sha.localeCompare(b.sha));
  const prior = input.priorCommits.map(toCommit);
  const allDates = [...prior, ...commits].map((c) => c.committedAt).sort();
  return {
    kind: "pull_request",
    repository: { id: 0, fullName: input.repository.fullName, defaultBranch: pr.base.ref || input.repository.defaultBranch },
    release: { id: pr.number, tagName: `PR #${pr.number}`, name: pr.title, body: pr.body, draft: !!pr.draft, prerelease: false, publishedAt: pr.updated_at },
    previous,
    window: { start: previous?.publishedAt ?? null, end: pr.updated_at },
    pulls: [
      {
        number: pr.number,
        title: pr.title,
        body: pr.body,
        labels: (pr.labels ?? []).map((l) => l.name),
        author: pr.user?.login ?? null,
        headRef: pr.head.ref,
        baseRef: pr.base.ref,
        mergeCommitSha: null,
        createdAt: pr.created_at,
        mergedAt: pr.updated_at, // "as of" time: the PR isn't merged yet
        draft: !!pr.draft,
      },
    ],
    commits,
    linkedShas: commits.map((c) => c.sha),
    priorAuthors: new Set(prior.map((c) => c.author).filter((a): a is string => !!a)),
    oldestImportedCommitAt: allDates[0] ?? null,
  };
}

export const COMMENT_MARKER = "<!-- releaseiq-review -->";

/** The PR comment: a short verdict, then the full audit report collapsed. */
export function renderPrComment(a: Assessment, repository: string, runUrl?: string): string {
  const n = a.narrative;
  const top = n.riskContributors.slice(0, 4);
  const lines = [
    COMMENT_MARKER,
    `## ReleaseIQ review: **${a.recommendation.decision}**`,
    "",
    `> ${a.risk.summary} ${a.recommendation.summary}`,
    "",
    "| Risk | Confidence | Business impact | Blast radius | Rollback |",
    "|---|---|---|---|---|",
    `| **${a.risk.score}/100** ${a.risk.level} | ${a.confidence.score}/100 ${a.confidence.level} | ${a.businessImpact.level} | ${a.blastRadius.level} | ${a.rollback.level} |`,
    "",
  ];
  if (top.length) {
    lines.push("**Top risk contributors**", "", ...top.map((c) => `- **${c.factor}** (+${c.points}): ${c.why}${c.evidence.length ? ` _(${c.evidence.slice(0, 3).map((e) => e.ref).join(", ")})_` : ""}`), "");
  }
  if (n.mitigatingFactors.present.length) lines.push(`**Mitigations found:** ${n.mitigatingFactors.present.map((m) => `${m.factor} (${m.points})`).join(", ")}`, "");
  if (a.recommendation.conditions.length) lines.push("**Before merging / deploying**", "", ...a.recommendation.conditions.map((c) => `- [ ] ${c}`), "");
  const approvals = n.deploymentStrategy.approvals.map((x) => x.role).join(", ");
  lines.push(`**Approvals suggested:** ${approvals}`, "");
  lines.push("<details><summary>Full assessment: technical summary, rollback plan, controls and audit narrative</summary>", "", renderMarkdown(n, { repository, tag: a.tagName, engineVersion: a.engineVersion, inputHash: a.inputHash }).replace(/^# .*\n/, ""), "", "</details>", "");
  lines.push(`<sub>ReleaseIQ Release Intelligence Engine v${a.engineVersion}: deterministic rules, every point explained. Input hash \`${a.inputHash.slice(0, 12)}\`${runUrl ? ` · [workflow run](${runUrl})` : ""}. Updated on every push to this PR.</sub>`);
  return lines.join("\n");
}

export function assessPullRequest(input: Parameters<typeof buildPullRequestContext>[0]) {
  return assessRelease(buildPullRequestContext(input));
}
