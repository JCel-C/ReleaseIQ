/**
 * GitHub Action entry point: Release Steward reviews a pull request.
 *   npx tsx scripts/review-pr.mts
 * Env (set by GitHub Actions): GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY,
 *   GITHUB_SERVER_URL, GITHUB_RUN_ID. Optional: RELEASEIQ_FAIL_ON_BLOCK=true makes "Block" fail the check.
 *   RELEASEIQ_OUT (default "releaseiq-out"): where the delivery documents are written; the workflow uploads it.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Import from the concrete modules: named imports through `export *` aren't visible to Node's ESM↔CJS interop.
import type { DeliveryContext } from "../lib/delivery/common";
import { canonicalJson } from "../lib/delivery/evidence";
import { COMMENT_MARKER, gateOf, renderPrComment } from "../lib/delivery/formats";
import { renderAll } from "../lib/delivery/index";
import { assessPullRequest, type CommitPayload, type PrPayload } from "../lib/engine/pr";
import { GitHubClient, GitHubError } from "../lib/server/github";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing environment variable ${k}`);
  return v;
};

const token = env("GITHUB_TOKEN");
const repo = env("GITHUB_REPOSITORY");
const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8")) as { pull_request?: PrPayload; repository?: { default_branch?: string } };
const pr = event.pull_request;
if (!pr) {
  console.log("Not a pull_request event. Nothing to review.");
  process.exit(0);
}

const gh = new GitHubClient(token);
const api = async (method: "POST" | "PATCH", path: string, body: unknown) => {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", "User-Agent": "Release Steward" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.json();
};

const commits = await gh.paginate<CommitPayload>(`/repos/${repo}/pulls/${pr.number}/commits`, 250);
let latestRelease = null;
try {
  latestRelease = await gh.get<{ tag_name: string; name: string | null; published_at: string | null; created_at: string }>(`/repos/${repo}/releases/latest`);
} catch (e) {
  if (!(e instanceof GitHubError && e.status === 404)) throw e;
}
let priorCommits: CommitPayload[] = [];
try {
  priorCommits = await gh.paginate<CommitPayload>(`/repos/${repo}/commits?sha=${encodeURIComponent(pr.base.ref)}&until=${encodeURIComponent(pr.created_at)}`, 100);
} catch (e) {
  if (!(e instanceof GitHubError && e.status === 409)) throw e; // empty base branch
}

const assessment = assessPullRequest({
  repository: { fullName: repo, defaultBranch: event.repository?.default_branch ?? pr.base.ref },
  pr,
  commits,
  latestRelease,
  priorCommits,
});
const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined;
const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
const delivery: DeliveryContext = {
  assessment,
  repository: repo,
  generatedAt: new Date().toISOString(),
  links: { pr: `${server}/${repo}/pull/${pr.number}`, run: runUrl },
};
const body = renderPrComment(delivery);

// Assessment Delivery: every format rendered from this one assessment, uploaded as a workflow artifact.
const outDir = process.env.RELEASEIQ_OUT ?? "releaseiq-out";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "assessment.json"), canonicalJson(assessment));
for (const f of renderAll(delivery)) writeFileSync(join(outDir, f.path), f.content);
console.log(`Wrote delivery documents to ${outDir}/`);

console.log(`Release Steward: PR #${pr.number}, risk ${assessment.risk.score}/100 (${assessment.risk.level}), ${assessment.recommendation.decision}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body.replace(COMMENT_MARKER, "") + "\n");

// One sticky comment per PR, updated on every push
try {
  const comments = await gh.paginate<{ id: number; body: string }>(`/repos/${repo}/issues/${pr.number}/comments`, 300);
  const existing = comments.find((c) => c.body?.includes(COMMENT_MARKER));
  if (existing) await api("PATCH", `/repos/${repo}/issues/comments/${existing.id}`, { body });
  else await api("POST", `/repos/${repo}/issues/${pr.number}/comments`, { body });
  console.log(existing ? "Updated the Release Steward comment." : "Posted the Release Steward comment.");
} catch (e) {
  // e.g. PRs from forks get a read-only token. The job summary still has the full review.
  console.warn(`Could not post the PR comment (${e instanceof Error ? e.message : e}). See the job summary.`);
}

const gate = gateOf(delivery).gate;
console.log(`Release Steward policy gate: ${gate.status}. ${gate.summary}`);
if (gate.status === "Blocked" && process.env.RELEASEIQ_FAIL_ON_GATE === "true") {
  console.error("Release Steward policy gate is Blocked. Failing the check (RELEASEIQ_FAIL_ON_GATE=true).");
  process.exit(1);
}
if (assessment.recommendation.decision === "Block" && process.env.RELEASEIQ_FAIL_ON_BLOCK === "true") {
  console.error("Release Steward recommends Block. Failing the check (RELEASEIQ_FAIL_ON_BLOCK=true).");
  process.exit(1);
}
