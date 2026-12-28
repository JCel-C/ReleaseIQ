import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { publish } from "../live/bus";
import { removeWebhook, saveWebhookStatus } from "../live/webhooks";
import { GitHubError, type GitHubClient } from "../server/github";
import { clientForUser, listInstallations, ownerOf, removeInstallation, saveInstallation, updateInstallationState, userInstallations, workspacesForInstallation, type GhInstallation } from "./app";

/**
 * Adding a GitHub App installation to a workspace (after GitHub sends the admin back to the setup URL),
 * and keeping installations in step with GitHub's installation webhooks.
 */

export const INSTALL_STATE_COOKIE = "riq_gh_install";

export class InstallError extends Error {
  constructor(public code: "not_yours" | "relogin" | "github", message: string) {
    super(message);
  }
}

/**
 * Add an installation to the workspace. The installation id comes from the browser, so it's only accepted
 * when GitHub confirms the signed-in person can see that installation (GET /user/installations with their
 * own token). Repositories on that account that were connected the old way move to the app: their
 * repository webhooks are removed, because the app's webhooks replace them.
 */
export async function completeInstallation(
  db: DatabaseSync,
  viewer: { id: number; login: string },
  installationId: number,
  personClient: GitHubClient | null,
): Promise<{ installation: GhInstallation; moved: string[] }> {
  if (!personClient) throw new InstallError("relogin", "Log in with GitHub again, then add the app.");
  let mine: GhInstallation[];
  try {
    mine = await userInstallations(personClient);
  } catch (e) {
    if (e instanceof GitHubError && (e.status === 401 || e.status === 403))
      throw new InstallError("relogin", "GitHub didn't accept your login for this. Log out, log in with GitHub again, then add the app.");
    throw new InstallError("github", e instanceof Error ? e.message : String(e));
  }
  const inst = mine.find((i) => i.id === installationId);
  if (!inst) throw new InstallError("not_yours", "That installation isn't one your GitHub account can manage.");
  saveInstallation(db, viewer.id, inst, viewer.login);

  // Move repositories connected with a person's token to the app.
  const account = (inst.account?.login ?? "").toLowerCase();
  const legacy = db
    .prepare(`SELECT r.id, r.full_name, w.hook_id FROM repositories r LEFT JOIN repository_webhooks w ON w.repository_id = r.id WHERE r.user_id = ?`)
    .all(viewer.id) as unknown as { id: number; full_name: string; hook_id: number | null }[];
  const owner = await clientForUser(db, viewer.id).catch(() => null);
  const moved: string[] = [];
  for (const r of legacy.filter((r) => ownerOf(r.full_name) === account)) {
    if (r.hook_id && owner) await removeWebhook(owner, r.full_name, r.hook_id); // best effort; a leftover hook only means duplicate events
    saveWebhookStatus(db, r.id, { status: "active", url: "GitHub App" });
    db.prepare(`UPDATE repository_webhooks SET hook_id = NULL WHERE repository_id = ?`).run(r.id);
    moved.push(r.full_name);
  }
  audit(db, {
    userId: viewer.id,
    actor: viewer.login,
    action: "github.app_installed",
    subject: inst.account?.login ?? `installation ${inst.id}`,
    summary: `Added the Release Steward GitHub App on ${inst.account?.login} (${inst.repository_selection === "all" ? "all repositories" : "selected repositories"})${moved.length ? `; ${moved.length} connected repositor${moved.length === 1 ? "y" : "ies"} now read through the app` : ""}`,
    details: { installationId: inst.id, accountType: inst.account?.type, selection: inst.repository_selection, moved },
  });
  publish({ userId: viewer.id, repositoryId: 0, repository: "", type: "governance.changed", title: `GitHub App added on ${inst.account?.login}` });
  return { installation: inst, moved };
}

/** Stop using an installation in this workspace (the app stays installed on GitHub until they remove it there). */
export function forgetInstallation(db: DatabaseSync, viewer: { id: number; login: string }, installationId: number): boolean {
  const row = listInstallations(db, viewer.id).find((i) => i.installation_id === installationId);
  if (!row) return false;
  removeInstallation(db, installationId, viewer.id);
  audit(db, { userId: viewer.id, actor: viewer.login, action: "github.app_removed", subject: row.account_login, summary: `Stopped using the GitHub App installation on ${row.account_login}`, details: { installationId } });
  return true;
}

export interface InstallationEvent {
  action?: string;
  installation?: GhInstallation;
  repository_selection?: string;
  repositories_added?: { full_name: string }[];
  repositories_removed?: { full_name: string }[];
  sender?: { login?: string };
}

/** GitHub's `installation` and `installation_repositories` webhooks. Returns the workspaces affected. */
export function handleInstallationEvent(db: DatabaseSync, event: string, body: InstallationEvent): number[] {
  const id = body.installation?.id;
  if (!id) return [];
  const workspaces = workspacesForInstallation(db, id);
  if (!workspaces.length) return [];
  const account = body.installation?.account?.login ?? `installation ${id}`;
  const by = body.sender?.login ?? "github";
  let summary = "";
  if (event === "installation") {
    if (body.action === "deleted") {
      removeInstallation(db, id);
      summary = `${by} uninstalled the Release Steward GitHub App from ${account}. Its repositories stop syncing until it's installed again.`;
    } else if (body.action === "suspend") {
      updateInstallationState(db, id, { suspendedAt: body.installation?.suspended_at ?? new Date().toISOString() });
      summary = `${by} suspended the Release Steward GitHub App on ${account}.`;
    } else if (body.action === "unsuspend") {
      updateInstallationState(db, id, { suspendedAt: null });
      summary = `${by} resumed the Release Steward GitHub App on ${account}.`;
    } else if (body.action === "new_permissions_accepted") {
      summary = `${by} accepted the GitHub App's updated permissions on ${account}.`;
    } else return [];
  } else if (event === "installation_repositories") {
    if (body.repository_selection) updateInstallationState(db, id, { selection: body.repository_selection });
    const added = (body.repositories_added ?? []).map((r) => r.full_name);
    const removed = (body.repositories_removed ?? []).map((r) => r.full_name);
    summary = `${by} changed the GitHub App's repositories on ${account}: ${added.length} added, ${removed.length} removed.`;
  } else return [];
  for (const w of workspaces) {
    audit(db, { userId: w, actor: "github", action: `github.app_${event === "installation" ? body.action : "repositories"}`, subject: account, summary, details: { installationId: id } });
    publish({ userId: w, repositoryId: 0, repository: "", type: "governance.changed", title: summary });
  }
  return workspaces;
}
