import { getDb } from "@/lib/db";
import { getRepository } from "@/lib/db/queries";
import { analyzeImpact, type ReleaseProfile } from "@/lib/graph";
import { loadGraph, profileFromAssessment } from "@/lib/graph/server";
import { error, json, parseId, withUser } from "@/lib/server/http";

export const runtime = "nodejs";

const LEVELS = ["Low", "Medium", "High", "Critical"] as const;

/**
 * GET /api/dependency-graph
 *   → the full graph built from your imported repositories, manifests and PRs
 * GET /api/dependency-graph?service=payments-api[&repositoryId=1&releaseId=12 | &riskLevel=High&breaking=1&api=1&data=1&tag=v4.12.0]
 *   → impact analysis: impacted services, upstream and downstream dependencies, and a drawable sub-graph.
 *     The release profile comes from the stored assessment when repositoryId + releaseId are given.
 */
export const GET = withUser(async (user, req: Request) => {
  const db = getDb();
  const url = new URL(req.url);
  const graph = loadGraph(db, user.id);
  const service = url.searchParams.get("service")?.toLowerCase();
  if (!service) return json({ graph });

  if (!graph.nodes.some((n) => n.id === service && n.connected)) {
    return error(`"${service}" is not a connected repository. Connect and import it to see its dependency graph.`, 404, { connectedServices: graph.nodes.filter((n) => n.connected).map((n) => n.id) });
  }

  let profile: ReleaseProfile = {};
  const repoId = parseId(url.searchParams.get("repositoryId") ?? "");
  const releaseId = parseId(url.searchParams.get("releaseId") ?? "");
  if (repoId && releaseId && getRepository(db, user.id, repoId)) profile = profileFromAssessment(db, repoId, releaseId) ?? {};
  else {
    const risk = url.searchParams.get("riskLevel");
    profile = {
      riskLevel: LEVELS.find((l) => l === risk),
      breaking: url.searchParams.get("breaking") === "1",
      apiChange: url.searchParams.get("api") === "1",
      dataChange: url.searchParams.get("data") === "1",
      tag: url.searchParams.get("tag") ?? undefined,
    };
  }
  return json({ impact: analyzeImpact(graph, service, profile) });
});
