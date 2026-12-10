// Release Steward PR review (GitHub Action) tests. Run with: npm test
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
  assert.match(md, new RegExp(`## Steward review: \\*\\*${a.recommendation.decision}\\*\\*`));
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

// ------------------------------------------------------------------ regression: JCel-C/ReleaseIQ PR #1
// A one-file config PR was scored as touching auth (from a "Co-Authored-By:" trailer), API contracts
// (from "GitHub API" in prose) and dependency upgrades (from "declare … dependencies" in the title).
test("regression PR #1: trailers, 'authored' and passing prose mentions don't create risk", () => {
  const a = assessPullRequest({
    repository: { fullName: "JCel-C/ReleaseIQ", defaultBranch: "main" },
    pr: {
      number: 1,
      title: "chore: declare Release Steward's own dependencies",
      body: "Adds `.releaseiq.yml` so the Dependency Graph Engine knows what Release Steward itself depends on (GitHub API). This PR is also the first live test of the **Release Steward review** workflow.\n\nTested: CI runs type check, 41 tests and the production build on this PR.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nhttps://claude.ai/code/session_01GDukievmrUwQpTGBFvgJs2",
      draft: false,
      user: { login: "jcel-c" },
      labels: [],
      head: { ref: "chore/releaseiq-self-declaration", sha: "c143f0e" },
      base: { ref: "main" },
      created_at: "2026-11-29T12:22:00Z",
      updated_at: "2026-11-29T12:22:58Z",
    },
    commits: [commit("c143f0e", "chore: declare Release Steward's own dependencies in .releaseiq.yml\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01GDukievmrUwQpTGBFvgJs2", "2026-11-29T12:21:00Z", "Release Steward")],
    latestRelease: null,
    priorCommits: [commit("c3a1664", "Release Steward MVP", "2026-11-29T12:19:00Z", "Release Steward")],
  });
  const keys = a.explanations.map((e) => e.key);
  for (const k of ["risk.change.auth", "risk.change.api", "risk.change.dependency"]) assert.ok(!keys.includes(k), `false positive: ${k}`);
  assert.equal(a.risk.level, "Low");
  assert.equal(a.recommendation.decision, "Approve");
  assert.equal(a.businessImpact.level, "Low");
  assert.ok(!a.narrative.deploymentStrategy.approvals.some((x) => x.role === "Change Advisory Board" || x.role === "Security"));
});

test("real signals still count: auth in a title, API in commits, an upgrade, repeated prose mentions", async () => {
  const { CATEGORIES } = await import("../lib/engine/taxonomy");
  const auth = CATEGORIES.find((c) => c.id === "auth")!.pattern;
  for (const s of ["fix(auth): rotate session tokens", "Add OAuth login", "authorization middleware", "authn/authz split"]) assert.ok(auth.test(s), s);
  for (const s of ["Co-authored work", "update author list", "authored by maya"]) assert.ok(!auth.test(s), s);
  const dep = CATEGORIES.find((c) => c.id === "dependency")!.pattern;
  for (const s of ["chore(deps): bump next from 15.0 to 15.1", "upgrade stripe-node 14 → 16", "update dependencies", "dependency update"]) assert.ok(dep.test(s), s);
  assert.ok(!dep.test("declare Release Steward's own dependencies"));
  const a = assessPullRequest({ ...input, pr: { ...pr, title: "feat: new refunds endpoint", body: "Adds an API for refunds. The API is versioned and the API docs are updated." } });
  assert.ok(a.explanations.some((e) => e.key === "risk.change.api")); // title + repeated mentions
});
