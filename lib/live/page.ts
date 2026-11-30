import { getDb } from "../db";
import { currentViewer } from "../server/session";
import { hasLiveData, repositoriesOf } from "./views";

/** Who is looking, and whether to show their live data or the demo. */
export async function liveContext() {
  const user = await currentViewer().catch(() => null);
  const db = getDb();
  const live = Boolean(user && hasLiveData(db, user.id));
  const owner = user ? user.workspace.ownerName || user.workspace.ownerLogin : "Contoso Bank";
  return { db, user, live, owner, repositoryIds: user && live ? repositoriesOf(db, user.id).map((r) => r.id) : [] };
}
