import { getDb } from "@/lib/db";
import { upsertPull } from "@/lib/db/queries";
import { audit } from "@/lib/governance/audit";
import { publish } from "@/lib/live/bus";
import { reposByGithubId, syncRepository } from "@/lib/live/sync";
import { markDelivery, verifySignature } from "@/lib/live/webhooks";
import { handleInstallationEvent, type InstallationEvent } from "@/lib/github/install";
import { handleProtectionRule, reviewDeployment, type ProtectionRuleEvent } from "@/lib/deployments";
import type { GhPull } from "@/lib/server/github";

export const runtime = "nodejs";

// POST /api/webhooks/github: GitHub repository webhook, or the GitHub App's webhook (push, pull_request,
// release, plus installation events). Verified with WEBHOOK_SECRET (also the app's webhook secret). Answers within milliseconds; the sync runs in the background.
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"))) return new Response("Invalid signature", { status: 401 });
  const event = req.headers.get("x-github-event") ?? "";
  if (event === "ping") return Response.json({ ok: true, pong: true });

  let body: { action?: string; ref?: string; repository?: { id?: number; default_branch?: string }; pull_request?: GhPull & { number: number }; release?: { tag_name?: string } };
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  // GitHub App: installations removed, suspended or given other repositories.
  if (event === "installation" || event === "installation_repositories") {
    const affected = handleInstallationEvent(getDb(), event, body as InstallationEvent);
    return Response.json({ ok: true, workspaces: affected.length });
  }
  // GitHub App: an environment's deployment waits for Release Steward (custom deployment protection rule).
  if (event === "deployment_protection_rule") {
    const db = getDb();
    const r = await handleProtectionRule(db, body as ProtectionRuleEvent);
    // Decide now; if the change is still waiting (approvals, or a commit not synced yet), sync the repository:
    // the sync re-checks waiting deployments when it finishes, and approvals re-check them too.
    if (r.reviewId) void reviewDeployment(db, r.reviewId).then((s) => (s === "waiting" && r.repositoryId ? syncRepository(r.repositoryId, { reason: "deployment" }) : undefined)).catch(() => undefined);
    return Response.json({ ok: true, review: r.reviewId, ignored: r.ignored }, { status: r.reviewId ? 202 : 200 });
  }
  const githubId = body.repository?.id;
  if (!githubId) return Response.json({ ok: true, ignored: "no repository" });

  const db = getDb();
  const repos = reposByGithubId(db, githubId);
  if (repos.length === 0) return Response.json({ ok: true, ignored: "repository not connected" });

  let prNumbers: number[] | undefined;
  let what = event;
  if (event === "push") {
    const branch = body.ref?.replace("refs/heads/", "");
    what = `push to ${branch}`;
  } else if (event === "pull_request" && body.pull_request) {
    prNumbers = [body.pull_request.number];
    what = `PR #${body.pull_request.number} ${body.action}`;
  } else if (event === "release") {
    what = `release ${body.release?.tag_name ?? ""} ${body.action}`.trim();
  } else {
    return Response.json({ ok: true, ignored: event });
  }

  for (const repo of repos) {
    markDelivery(db, repo.id);
    audit(db, { userId: repo.user_id, actor: "github", action: "webhook.received", repositoryId: repo.id, subject: repo.full_name, summary: `GitHub: ${what}`, details: { event, delivery: req.headers.get("x-github-delivery") } });
    if (body.pull_request) upsertPull(db, repo.id, body.pull_request); // PR state is visible immediately
    publish({ userId: repo.user_id, repositoryId: repo.id, repository: repo.full_name, type: "webhook.received", title: `GitHub: ${what}`, detail: repo.full_name });
    void syncRepository(repo.id, { reason: "webhook", prNumbers, manifests: event === "push" });
  }
  return Response.json({ ok: true, accepted: repos.length }, { status: 202 });
}
