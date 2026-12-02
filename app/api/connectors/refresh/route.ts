import { getDb } from "@/lib/db";
import { audit } from "@/lib/governance/audit";
import { publish } from "@/lib/live/bus";
import { repositoriesOf } from "@/lib/live/views";
import { json, withAdmin } from "@/lib/server/http";
import { refreshWorkItems } from "@/lib/workitems/connectors";
import { recentRepoRefs } from "@/lib/workitems/links";

export const runtime = "nodejs";

// POST /api/connectors/refresh → re-fetch every work item referenced by recent PRs and commits (admins)
export const POST = withAdmin(async (user) => {
  const db = getDb();
  const refs = repositoriesOf(db, user.id).flatMap((r) => recentRepoRefs(db, user.id, r.id));
  const r = await refreshWorkItems(db, user.id, refs, { force: true });
  audit(db, { userId: user.id, actor: user.login, action: "connector.refreshed", summary: `Refreshed work items: ${r.fetched} fetched${r.errors.length ? `, ${r.errors.length} error(s)` : ""}`, details: { references: refs.length, ...r } });
  publish({ userId: user.id, repositoryId: 0, repository: "", type: "governance.changed", title: `Work items refreshed (${r.fetched})` });
  return json({ references: refs.length, ...r });
});
