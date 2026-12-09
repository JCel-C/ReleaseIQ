import { assessRelease } from "./assess";
import { renderPrComment as renderPrCommentFromDelivery } from "../delivery/formats";
import type { Assessment, ReleaseContext, TestEvidence } from "./types";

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
  /** Test results uploaded from CI for the PR's commits (lib/testresults). */
  tests?: TestEvidence;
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
    ...(input.tests?.suites.length ? { tests: input.tests } : {}),
    priorAuthors: new Set(prior.map((c) => c.author).filter((a): a is string => !!a)),
    oldestImportedCommitAt: allDates[0] ?? null,
  };
}

export { COMMENT_MARKER } from "../delivery/formats";

/** Back-compat wrapper: the PR comment now lives in lib/delivery (one renderer per format). */
export function renderPrComment(a: Assessment, repository: string, runUrl?: string): string {
  return renderPrCommentFromDelivery({ assessment: a, repository, generatedAt: "1970-01-01T00:00:00.000Z", links: runUrl ? { run: runUrl } : undefined });
}

export function assessPullRequest(input: Parameters<typeof buildPullRequestContext>[0]) {
  return assessRelease(buildPullRequestContext(input));
}
