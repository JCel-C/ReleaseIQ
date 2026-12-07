import { cookies } from "next/headers";
import { getDb } from "../db";
import { currentViewer } from "../server/session";
import { REPO_SCOPE_COOKIE, resolveScope } from "./repoScope";
import { hasLiveData, repositoriesOf, type RepoScope } from "./views";
import { billingSnapshot, deletionScheduledFor, ensureOrg, stateOf, usageOf } from "../org";

/**
 * Who is looking, whether to show their live data or the demo, and which repositories the
 * top-bar picker narrows the screens to (`scope`: null = all; `repositoryIds` = the ones shown).
 */
export async function liveContext() {
  const user = await currentViewer().catch(() => null);
  const db = getDb();
  const live = Boolean(user && hasLiveData(db, user.id));
  const org = user ? ensureOrg(db, user.id) : null;
  const orgStatus = org ? stateOf(org, usageOf(db, user!.id), new Date(), billingSnapshot(db, org.id), deletionScheduledFor(db, user!.id)) : null;
  const owner = org?.name ?? (user ? user.workspace.ownerName || user.workspace.ownerLogin : "Contoso Bank");
  let scope: RepoScope = null;
  if (user && live) scope = resolveScope(db, user.id, (await cookies().catch(() => null))?.get(REPO_SCOPE_COOKIE)?.value);
  const all = user && live ? repositoriesOf(db, user.id).map((r) => r.id) : [];
  return { db, user, live, owner, org, orgStatus, scope, repositoryIds: scope ?? all };
}
