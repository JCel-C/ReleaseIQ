import { RULE_LABEL } from "./features";
import { BAD_OUTCOMES, type HistoricalInsight, type MemoryEntry, type ReleaseFeatures, type SimilarRelease } from "./types";

/**
 * Deterministic release similarity in [0, 1], a weighted blend of explainable components.
 * Weights sum to 1. Change them here (and bump MEMORY_VERSION).
 */
export const WEIGHTS = {
  changeProfile: 0.3, // cosine over change-category counts (log-scaled)
  riskProfile: 0.25, // Jaccard over risk rules that fired
  components: 0.1, // Jaccard over components / scopes
  sameService: 0.1,
  scale: 0.1, // closeness of size (commits + PRs, log-scaled)
  riskScore: 0.1, // closeness of risk score
  semver: 0.05, // same semver bump
} as const;

const jaccard = (a: string[], b: string[]) => {
  if (!a.length && !b.length) return 1;
  const A = new Set(a);
  const inter = b.filter((x) => A.has(x)).length;
  return inter / (A.size + new Set(b).size - inter);
};
function cosine(a: Record<string, number>, b: Record<string, number>) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  if (!keys.length) return 1;
  let dot = 0, na = 0, nb = 0;
  for (const k of keys) {
    const x = Math.log1p(a[k] ?? 0), y = Math.log1p(b[k] ?? 0);
    dot += x * y; na += x * x; nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
const closeness = (x: number, y: number, range: number) => Math.max(0, 1 - Math.abs(x - y) / range);
const size = (f: ReleaseFeatures) => Math.log1p(f.commits + f.pulls);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function compareFeatures(t: ReleaseFeatures, c: ReleaseFeatures) {
  const parts = [
    { key: "changeProfile", label: "Change profile", score: cosine(t.categories, c.categories) },
    { key: "riskProfile", label: "Risk profile", score: jaccard(t.riskRules, c.riskRules) },
    { key: "components", label: "Components", score: jaccard(t.components, c.components) },
    { key: "sameService", label: "Same service", score: t.service === c.service ? 1 : 0 },
    { key: "scale", label: "Size", score: closeness(size(t), size(c), Math.max(size(t), size(c), 1)) },
    { key: "riskScore", label: "Risk score", score: closeness(t.riskScore, c.riskScore, 100) },
    { key: "semver", label: "Version bump", score: t.semverBump === c.semverBump ? 1 : 0 },
  ] as const;
  const similarity = parts.reduce((s, p) => s + p.score * WEIGHTS[p.key], 0);

  const shared: string[] = [];
  if (t.service === c.service) shared.push(`same service (${t.service})`);
  for (const k of t.riskRules) if (c.riskRules.includes(k) && RULE_LABEL[k]) shared.push(RULE_LABEL[k]);
  const sharedComponents = t.components.filter((x) => c.components.includes(x) && !/[A-Z ]/.test(x));
  if (sharedComponents.length) shared.push(`components: ${sharedComponents.slice(0, 3).join(", ")}`);
  if (t.semverBump === c.semverBump && t.semverBump !== "unknown") shared.push(`${t.semverBump} version bump`);

  const diffs: string[] = [];
  for (const k of t.riskRules) if (!c.riskRules.includes(k) && RULE_LABEL[k]) diffs.push(`only this release has ${RULE_LABEL[k]}`);
  for (const k of c.riskRules) if (!t.riskRules.includes(k) && RULE_LABEL[k]) diffs.push(`only the past release had ${RULE_LABEL[k]}`);
  const ratio = (c.commits + c.pulls) / Math.max(1, t.commits + t.pulls);
  if (ratio >= 2) diffs.push(`past release was ${ratio.toFixed(1)}× larger`);
  else if (ratio <= 0.5) diffs.push(`past release was ${(1 / Math.max(ratio, 0.01)).toFixed(1)}× smaller`);

  return { similarity: r2(similarity), shared, diffs, components: parts.map((p) => ({ label: p.label, score: r2(p.score), weight: WEIGHTS[p.key] })) };
}

/** Rank memory by similarity to `target`. Excludes the target itself; ties broken by date, then id. */
export function findSimilar(target: ReleaseFeatures, memory: MemoryEntry[], opts: { limit?: number; minSimilarity?: number; excludeReleaseId?: number | string; before?: string } = {}): SimilarRelease[] {
  const { limit = 5, minSimilarity = 0.35, excludeReleaseId, before } = opts;
  return memory
    .filter((m) => m.releaseId !== excludeReleaseId && (!before || m.publishedAt < before))
    .map((entry) => {
      const c = compareFeatures(target, entry.features);
      return { entry, similarity: c.similarity, sharedTraits: c.shared, differences: c.diffs.slice(0, 4), components: c.components };
    })
    .filter((s) => s.similarity >= minSimilarity)
    .sort((a, b) => b.similarity - a.similarity || b.entry.publishedAt.localeCompare(a.entry.publishedAt) || String(a.entry.releaseId).localeCompare(String(b.entry.releaseId)))
    .slice(0, limit);
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const OUTCOME_TEXT: Record<string, string> = { success: "succeeded", degraded: "degraded service", hotfixed: "needed a hotfix", rolled_back: "was rolled back", incident: "caused an incident", not_deployed: "was not deployed" };

/** What happened to releases like this one, against the baseline across all memory. */
export function historicalInsight(similar: SimilarRelease[], memory: MemoryEntry[]): HistoricalInsight {
  const known = similar.filter((s) => s.entry.outcome && s.entry.outcome.status !== "not_deployed");
  const isBad = (m: MemoryEntry) => !!m.outcome && (BAD_OUTCOMES.includes(m.outcome.status) || m.incidents.some((i) => i.relation !== "related"));
  const bad = known.filter((s) => isBad(s.entry));
  const all = memory.filter((m) => m.outcome && m.outcome.status !== "not_deployed");
  const allBad = all.filter(isBad).length;
  const similarBadRate = known.length ? (bad.length + 1) / (known.length + 2) : null; // Laplace smoothing
  const baselineRate = all.length ? (allBad + 1) / (all.length + 2) : null;
  const lift = similarBadRate !== null && baselineRate ? Math.round((similarBadRate / baselineRate) * 10) / 10 : null;

  let statement: string;
  if (!similar.length) statement = "No sufficiently similar past releases in memory yet.";
  else if (!known.length) statement = `${similar.length} similar past release${similar.length === 1 ? "" : "s"} found, but none have a recorded outcome yet.`;
  else {
    const examples = bad.slice(0, 2).map((s) => `${s.entry.service} ${s.entry.tag} ${OUTCOME_TEXT[s.entry.outcome!.status] ?? s.entry.outcome!.status}${s.entry.incidents[0] ? ` (${s.entry.incidents[0].externalRef})` : ""}`);
    statement =
      `${bad.length} of ${known.length} similar past releases with a known outcome had problems${examples.length ? `: ${examples.join("; ")}` : ""}.` +
      (lift !== null && all.length >= 3 ? ` Estimated problem rate for releases like this: ${pct(similarBadRate!)} vs ${pct(baselineRate!)} baseline across ${all.length} releases (${lift}×).` : "");
  }
  const lessons = [...new Set(bad.flatMap((s) => s.entry.incidents.filter((i) => i.summary).map((i) => `${i.externalRef}: ${i.summary}`)))].slice(0, 3);
  return { similarWithOutcome: known.length, badAmongSimilar: bad.length, similarBadRate: similarBadRate === null ? null : r2(similarBadRate), baselineRate: baselineRate === null ? null : r2(baselineRate), baselineCount: all.length, liftVsBaseline: lift, statement, lessons };
}
