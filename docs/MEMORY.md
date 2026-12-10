# Release Memory (v1.0.0)

Release Steward remembers every release: what was decided, what actually happened, and which incidents followed. Every new release is compared against that history: **"Similar Releases"**.

## 1. What is stored per release

| Part | Stored in | Notes |
|---|---|---|
| **Assessment** | `release_assessments` + `assessment_explanations` (existing) | Current assessment with every explanation |
| **Decision snapshot** | `release_memory.decision_*` | Risk, confidence, recommendation, engine version, input hash and summary, **frozen at first assessment**. Re-assessments never change what was decided. |
| **Fingerprint** | `release_memory.features` | Change categories, risk rules fired, components, size, authors, semver bump, risk score, timing. Kept current as data arrives |
| **Recommendation** | snapshot + assessment | Decision-time and current |
| **Outcome** | `release_outcomes` | `success`, `degraded`, `hotfixed`, `rolled_back`, `incident` or `not_deployed`, with source (`manual`/`inferred`), confidence and evidence |
| **Incident linkage** | `incidents` + `incident_releases` | External ref (INC-1043), severity, start/resolve times, customer-impact minutes, root cause / lesson. Linked as `caused`, `contributed` or `related` |

Memory is captured automatically whenever the Release Intelligence Engine assesses a release (after every import, or `POST /assessments`). Deleting a repository deletes its memory, outcomes and incident links. The incident records themselves are kept.

## 2. Outcomes

**Manual (authoritative):** `PUT /api/repositories/:id/releases/:releaseId/outcome`. Overrides inference and is never overwritten by it.

**Inferred** from imported data, conservatively:

| Rule | Outcome | Confidence |
|---|---|---|
| The next release reverts PRs from this release (`Revert "… (#123)"`) | rolled_back | 0.75 |
| Next release within 72 h with hotfix/urgent/incident/revert changes | hotfixed | 0.65 |
| Next release within 72 h as a patch bump | hotfixed | 0.50 |
| No revert or hotfix release within 7 days | success | 0.50 |
| Less than 7 days observed | not set ("too early to tell") | n/a |

## 3. Similar Releases

Similarity ∈ [0, 1] is a weighted blend of explainable parts (weights sum to 1):

| Component | Weight | How |
|---|---|---|
| Change profile | 0.30 | Cosine over change-category counts (log-scaled) |
| Risk profile | 0.25 | Jaccard over risk rules that fired (migrations, weekend, unlinked commits…) |
| Components | 0.10 | Jaccard over scopes / blast components |
| Same service | 0.10 | 1 if same service |
| Size | 0.10 | Closeness of log(commits + PRs) |
| Risk score | 0.10 | 1 − \|Δrisk\| / 100 |
| Version bump | 0.05 | Same semver bump |

- Matches ≥ 0.35 are returned, ranked by similarity, then most recent. For a stored release only **earlier** releases are compared ("what did we learn before this?").
- Each match explains itself: **shared traits** ("database migrations", "a late-week release", "same service"), **differences**, and the per-component scores.
- **Historical insight:** the problem rate among similar releases with known outcomes vs the baseline across all memory. Both are Laplace-smoothed, `(bad + 1) / (n + 2)`, so two releases don't read as 100%. Includes the lift (×) and **lessons** from linked incidents' root causes.

Example (demo memory):

> 3 of 5 similar past releases with a known outcome had problems: payments-api v4.7.0 was rolled back (INC-1043); payments-api v4.0.0 was rolled back (INC-0911). Estimated problem rate for releases like this: 57% vs 41% baseline across 15 releases (1.4×).
> → INC-1043: Migration ran before dual-write was enabled. Use expand/contract and a reconciliation canary.

## 4. API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/repositories/:id/releases/:releaseId/memory` | Snapshot, fingerprint, outcome, incidents |
| PUT | `/api/repositories/:id/releases/:releaseId/outcome` | `{ status, notes?, deployedAt? }` record the outcome |
| GET | `/api/repositories/:id/releases/:releaseId/similar?limit=5` | Similar earlier releases + insight |
| POST | `/api/memory/similar` | `{ features, tag?, limit? }` compare a candidate release against memory (404 if its service has no history) |
| GET | `/api/memory/compare?a=<releaseId>&b=<releaseId>` | Side-by-side comparison |
| GET | `/api/incidents` | Incidents with linked releases |
| POST | `/api/incidents` | `{ externalRef, title, severity: SEV1–4, startedAt, resolvedAt?, customerImpactMinutes?, summary?, releases: [{ releaseId, relation }] }`. Upserts by `externalRef`, so it's safe to call from an incident tool webhook |

## 5. In Release Details

**Similar releases** panel, under "What breaks if this release fails":
- an insight box (amber when the problem rate is ≥ 1.2× baseline) with lessons from incidents
- each similar release with similarity %, outcome, incident badges (ref, severity, impact minutes), what was decided at the time, and shared traits
- click a release for a **side-by-side comparison**: risk, recommendation, size, change types, components, outcome, incidents, why they match, differences

It uses **your release memory** when the service has history, and a labelled **demo memory** (fictional Contoso history, including INC-1043, INC-0988, INC-0911, INC-1012 and INC-1101) otherwise.

## 6. Files

```
lib/memory/
  types.ts        MemoryEntry, Outcome, IncidentLink, ReleaseFeatures, SimilarityResult
  features.ts     fingerprint from an assessment + readable trait labels
  similarity.ts   compareFeatures, findSimilar, historicalInsight (pure, deterministic)
  outcomes.ts     inferOutcome (pure)
  store.ts        capture, outcomes, incidents, reads, similar, compare (SQLite)
  demo.ts         demo memory + fingerprint for sample releases
components/release/SimilarReleases.tsx
tests/memory.test.mts
```

## 7. Next steps

- **Feed memory into the risk score:** a calibrated "history" factor once there are enough outcomes (e.g. ≥ 50), shipped as a new engine version.
- **Incident tool webhook** (ServiceNow / PagerDuty) posting to `POST /api/incidents`.
- **Outcome capture in the UI** next to Approve/Reject once real releases are shown in Release Details.
