// ReleaseIQ PR review (GitHub Action) tests. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

const { buildPullRequestContext, assessPullRequest, renderPrComment, COMMENT_MARKER } = await import("../lib/engine/pr");

const commit = (sha: string, message: string, date: string, login = "maya") => ({ sha: sha.padEnd(40, "0"), commit: { message, author: { name: login, date }, committer: { date } }, author: { login }, parents: [{ sha: "p" }] });
const pr = {
  number: 42,
  title: "feat(settlement): migrate ledger_entries to partitioned table",
  body: "Adds a partitioned ledger table with an expand/contract migration. Tested in staging with a full backfill.",
  draft: false,
  user: { login: "maya" },
  labels: [{ name: "payments" }],
  head: { ref: "feat/partition", sha: "h" },
  base: { ref: "main" },
  created_at: "2026-11-28T17:50:00Z", // Saturday evening (UTC): timing must NOT count for a PR review
  updated_at: "2026-11-28T18:10:00Z",
};
const input = {
  repository: { fullName: "contoso/releaseiq", defaultBranch: "main" },
  pr,
  commits: [commit("c1", "feat: partitioned ledger_entries migration", "2026-11-28T17:00:00Z"), commit("c2", "test: migration backfill tests", "2026-11-28T17:30:00Z")],
  latestRelease: { tag_name: "v1.4.0", name: "v1.4.0", published_at: "2026-11-20T10:00:00Z", created_at: "2026-11-20T10:00:00Z" },
  priorCommits: [commit("p1", "chore: older work", "2026-11-10T10:00:00Z", "maya")],
};

test("PR context: one pull, its commits linked, PR mode, window from the latest release", () => {
  const ctx = buildPullRequestContext(input);
  assert.equal(ctx.kind, "pull_request");
  assert.equal(ctx.release.tagName, "PR #42");
  assert.equal(ctx.pulls.length, 1);
  assert.deepEqual(ctx.linkedShas, ctx.commits.map((c) => c.sha));
  assert.equal(ctx.window.start, "2026-11-20T10:00:00Z");
  assert.ok(ctx.priorAuthors.has("maya"));
});

test("PR mode: no timing, cadence, fast-merge or unlinked-commit penalties; change rules still apply", () => {
  const a = assessPullRequest(input);
  const keys = a.explanations.map((e) => e.key);
  for (const k of ["risk.timing.weekend", "risk.timing.hours", "risk.cadence.big_batch", "risk.cadence.rapid", "risk.process.fast_merge", "risk.process.unlinked"]) assert.ok(!keys.includes(k), k);
  assert.ok(keys.includes("risk.change.migration") && keys.includes("risk.change.payments"));
  assert.ok(keys.includes("risk.mitigation.tests"));
  assert.notEqual(a.recommendation.decision, "Delay"); // timing never delays a PR review
  assert.match(a.summary, /^PR #42 \(pull request\) ships 1 merged PR and 2 commits/);
  const controls = Object.fromEntries(a.narrative.auditNarrative.controls.map((c) => [c.id, c.status]));
  assert.equal(controls.peer_review, "Satisfied");
});

test("PR comment: sticky marker, verdict table, conditions and the collapsed full report", () => {
  const a = assessPullRequest(input);
  const md = renderPrComment(a, "contoso/releaseiq", "https://github.com/contoso/releaseiq/actions/runs/1");
  assert.ok(md.startsWith(COMMENT_MARKER));
  assert.match(md, new RegExp(`## ReleaseIQ review: \\*\\*${a.recommendation.decision}\\*\\*`));
  assert.ok(md.includes(`**${a.risk.score}/100**`));
  assert.ok(md.includes("<details>") && md.includes("## Audit narrative"));
  assert.ok(md.includes("[workflow run](https://github.com/contoso/releaseiq/actions/runs/1)"));
  // deterministic
  assert.equal(renderPrComment(assessPullRequest(input), "contoso/releaseiq"), renderPrComment(assessPullRequest(input), "contoso/releaseiq"));
});

test("PR without description is flagged as such", () => {
  const a = assessPullRequest({ ...input, pr: { ...pr, body: "" } });
  assert.ok(a.explanations.some((e) => e.key === "risk.notes.missing" && e.label === "No PR description"));
  assert.ok(a.recommendation.conditions.includes("Add a PR description: what changes, why, and how it was tested.") || a.recommendation.decision === "Approve");
});
