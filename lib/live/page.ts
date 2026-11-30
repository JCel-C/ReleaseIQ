import { getDb } from "../db";
import { currentUser } from "../server/session";
import { hasLiveData, repositoriesOf } from "./views";

/** Who is looking, and whether to show their live data or the demo. */
export async function liveContext() {
  const user = await currentUser().catch(() => null);
  const db = getDb();
  const live = Boolean(user && hasLiveData(db, user.id));
  return { db, user, live, owner: user ? user.name || user.login : "Contoso Bank", repositoryIds: user && live ? repositoriesOf(db, user.id).map((r) => r.id) : [] };
}
