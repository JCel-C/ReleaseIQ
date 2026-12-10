# Release Intelligence Engine (v1.4.0)

Turns imported GitHub pull requests, commits and releases into **explainable, deterministic release risk assessments**.

For every release it produces:

| # | Output | Range / values |
|---|---|---|
| 1 | Risk score | 1–100 · Low < 30 ≤ Medium < 55 ≤ High < 75 ≤ Critical |
| 2 | Confidence score | 5–100 · Low < 50 ≤ Medium < 75 ≤ High |
| 3 | Release summary | Deterministic text: scope, themes, highlights, verdict |
| 4 | Business impact | 0–100 · Low / Moderate / High / Critical, plus summary |
| 5 | Technical impact | 0–100 · Low / Moderate / High / Critical, plus summary |
| 6 | Blast radius | 0–100 · Contained / Moderate / Wide / Extensive, plus components |
| 7 | Rollback complexity | 0–100 · Low / Medium / High / Very high, plus rollback strategy |
| 8 | Deployment recommendation | Approve · Approve with conditions · Delay · Block, plus conditions |

**Every number is explainable.** Each scoring rule that fires stores a row with its rule id, points, cap, rationale and the exact PRs and commits that triggered it. A dimension's score is the clamped sum of its rows, and the test suite checks this.

---

## 1. Architecture

```
        imported data (SQLite)                         lib/engine/
 ┌────────────────────────────────┐
 │ releases · pull_requests ·     │   context.ts   ┌──────────────────────────────┐
 │ commits  (from GitHub import)  │───────────────▶│ 1. Attribution               │ which PRs/commits
 └────────────────────────────────┘                │    window = (prev, this]     │ belong to the release
                                                   └──────────────┬───────────────┘
                                     taxonomy.ts                  ▼
                                   ┌──────────┐    ┌──────────────────────────────┐
                                   │ 12 change│───▶│ 2. Signal extraction         │ categories, markers,
                                   │categories│    │    signals.ts                │ process, people, timing,
                                   │ + markers│    └──────────────┬───────────────┘ semver, mitigations
                                   └──────────┘                   ▼
                                                   ┌──────────────────────────────┐
                                                   │ 3. Scoring (pure, versioned) │ Ledger of Explanations
                                                   │    scoring.ts                │ → 6 scores + levels
                                                   │ 4. Recommendation rules      │ → decision + conditions
                                                   └──────────────┬───────────────┘
                                                                  ▼
                                                   ┌──────────────────────────────┐
                                                   │ 5. Assessment + input hash   │ assess.ts (no clock,
                                                   └──────────────┬───────────────┘ no randomness, no I/O)
                                                                  ▼
                                     store.ts      release_assessments  ──<  assessment_explanations
```

| File | Responsibility |
|---|---|
| `types.ts` | Public types and `ENGINE_VERSION` |
| `taxonomy.ts` | Change categories (regex + weights per dimension + rationale + deployment condition) and markers (breaking, revert, hotfix, flag, test, destructive, docs-only) |
| `context.ts` | Loads one release's inputs from SQLite: the attribution window, PRs, commits, prior authors, history coverage |
| `signals.ts` | Turns raw inputs into signals, each carrying its evidence |
| `scoring.ts` | All scoring rules and recommendation rules |
| `assess.ts` | Pure orchestrator: `assessRelease(ctx)`, summary, `hashInputs(ctx)` |
| `narrative.ts` | Risk Explanation v2: audience narratives, control observations, Markdown export |
| `store.ts` | Persistence (`saveAssessment`, `assessRepository`) and reads (`listAssessments`, `getAssessment`) |

### When it runs

- **Automatically after every successful GitHub import** (`lib/server/importer.ts`). Engine errors never fail an import.
- **On demand:** `POST /api/repositories/:id/assessments` (`{ "force": true }` recomputes even when the inputs haven't changed).
- **Incremental:** a release is re-scored only if its input hash or the engine version changed.

---

## 2. Attribution

A release contains:
- every **merged PR** whose base is the default branch, merged in `(previous release, this release]`
- every **default-branch commit** committed in the same window

Details:
- *Previous release* = the latest earlier **non-draft** release, because drafts never shipped and so don't close a window.
- Releases are ordered by `published_at`, falling back to `created_at`, then by id. This makes the order deterministic.
- **Change units** = merged PRs plus commits not linked to any of those PRs. A commit is linked if it's the PR's merge commit or references `(#123)` / `Merge pull request #123`. This prevents double-counting squash commits, and makes unreviewed direct commits visible. `Merge branch 'main' into …` commits are ignored as noise.

---

## 3. Signals

| Signal | Source |
|---|---|
| Change categories (12) | Regex over PR title, description, labels and head branch, and over commit messages. Docs-only changes (`docs:` / `style:`) are excluded |
| Breaking changes | `type!:` or `BREAKING CHANGE` |
| Destructive operations | drop/rename column or table, delete from, truncate, backfill, irreversible |
| Reverts / hotfixes | `Revert "…"` · hotfix, urgent, emergency, incident, sev1/2 |
| Unlinked commits | Commits with no merged PR (no review trail) |
| Fast merges | PR merged less than 60 min after it was opened |
| Undocumented PRs | Description under 20 characters |
| First-time contributors | Authors not seen on the default branch before the window |
| Timing | Published Fri–Sun or outside 06:00–18:00 **UTC** |
| Cadence | Days since the previous release |
| Semantic version | major / minor / patch / pre-release, comparing tags |
| Mitigations | Feature flags / canary, tests, small batch, docs-only |
| Components | Conventional-commit scopes (`feat(settlement): …`), else the change areas touched |

### Change categories

| Category | Risk (first / each / cap) | Business | Technical | Blast | Rollback |
|---|---|---|---|---|---|
| Database migrations | 12 / 2 / 18 | 15 | 25 | 10 | 35 |
| Payments & financial flows | 8 / 1 / 12 | 40 | 10 | 10 | 10 |
| Authentication & access control | 8 / 1 / 12 | 30 | 12 | 20 | 10 |
| Security-sensitive | 6 / 1 / 9 | 25 | 10 | 10 | 5 |
| Infrastructure | 7 / 1 / 10 | 10 | 20 | 20 | 20 |
| Runtime configuration | 4 / 1 / 6 | 5 | 8 | 10 | 10 |
| Dependency upgrades | 3 / 1 / 6 | 5 | 12 | 10 | 5 |
| API & integration contracts | 5 / 1 / 8 | 20 | 15 | 20 | 10 |
| Customer-facing surfaces | 2 / 1 / 4 | 15 | 5 | 5 | 0 |
| Data processing & integrity | 5 / 1 / 8 | 15 | 12 | 10 | 20 |
| Performance & concurrency | 4 / 1 / 6 | 5 | 15 | 10 | 5 |
| Shared / core modules | 3 / 1 / 5 | 5 | 12 | 15 | 0 |

---

## 4. Scoring rules

### Risk (1–100)

| Rule | Points |
|---|---|
| `risk.base` | +5 |
| `risk.volume.commits` | 10 × log₂(1+commits) / log₂(201), max 10 |
| `risk.volume.pulls` | 8 × log₂(1+PRs) / log₂(41), max 8 |
| `risk.change.<category>` | first + each × (matches − 1), capped per category. **All categories together capped at 40** (`risk.change.cap`) |
| `risk.breaking` | 10 (+2 each extra, max 14) |
| `risk.destructive` | 6 (+1 each extra, max 8) |
| `risk.process.unlinked` | 8 × unlinked/commits (needs ≥ 2 unlinked) |
| `risk.process.fast_merge` | 2 each, max 6 |
| `risk.process.undocumented` | 4 × undocumented/PRs (≥ 3 PRs) |
| `risk.stability.reverts` | 3 each, max 6 |
| `risk.stability.hotfix` | 4 (+1 each extra, max 6) |
| `risk.people.first_time` | 1 each, max 4 |
| `risk.people.many` / `concentrated` | +3 if more than 8 authors / +3 if a single author with 15+ changes |
| `risk.timing.weekend` / `hours` | +4 Fri–Sun / +2 outside 06–18 UTC |
| `risk.cadence.big_batch` / `rapid` | +4 if more than 30 days (+6 if more than 60) / +3 if less than 1 day |
| `risk.semver.*` | major +8 · minor +2 · patch 0 · pre-release −4 |
| `risk.notes.missing` | +2 (notes under 40 characters) |
| `risk.mitigation.flags` | −1.5 each, max −6 |
| `risk.tests.failing` | +12, +2 per further failing test, max +20 (test results uploaded from CI; evidence = the failing tests) |
| `risk.tests.coverage` | +6 if line coverage < 40%, +3 if < 60% |
| `risk.mitigation.test_results` | −4 when every uploaded test passed (−6 with line coverage ≥ 80%) |
| `risk.mitigation.tests` | −1 each, max −5 |
| `risk.mitigation.small` | −4 (≤ 3 changes and ≤ 10 commits) |
| `risk.mitigation.docs` | −6 (docs-only release) |

### Confidence (5–100)

Starts at 100. Deductions:

| Rule | Points |
|---|---|
| No changes attributed | −45 |
| Small sample (< 3 changes) | −15 |
| First release in history | −15 |
| Window not fully imported (oldest imported commit is after the window start) | −25 |
| Commits but no PR metadata | −10 |
| Missing PR descriptions | −10 × share |
| No labels (≥ 3 PRs) | −5 |
| Low-information messages ("fix", "wip", under 12 characters) | −10 × share |
| No file-level diff statistics (v1 data limitation) | −10 |
| More than 20% of uploaded tests skipped | −5 |

### Business impact, technical impact, blast radius, rollback (0–100)

- **Business:** Σ category business weights, + major version 15, + breaking 15.
- **Technical:** change units × 2.5 (max 35), + Σ category technical weights (max 50), + breaking 10, + scopes × 3 (max 15).
- **Blast radius:** components × 6 (max 40), + Σ category blast weights (max 45), + breaking 15.
- **Rollback:** Σ category rollback weights (max 60), + destructive 20, + breaking 15, + major 10, − flags 15 × flagged share, − small batch 10. Comes with a **rollback strategy**: disable flags → redeploy the previous tag → down-migration or forward-fix for schema/data → revert infra separately → restore config.

### Deployment recommendation (first matching rule wins)

| Order | Rule | Decision |
|---|---|---|
| 1 | Risk ≥ 80 | **Block** |
| 2 | Destructive operations **and** breaking change | **Block** |
| 3 | Rollback ≥ 75 **and** business impact ≥ 75 | **Block** |
| 4 | Failing tests in the results uploaded from CI | **Delay** (fix the tests) |
| 5 | Risk ≥ 55 **and** published Fri–Sun or out of hours | **Delay** (reschedule) |
| 6 | 2+ reverts in the release | **Delay** (stabilise) |
| 7 | Risk ≥ 35 **or** confidence < 50 **or** rollback ≥ 50 **or** blast ≥ 50 | **Approve with conditions** |
| 8 | Otherwise | **Approve** |

**Conditions** come from the categories touched (for example, migrations → "Verify the down-migration in staging", payments → "Run reconciliation checks", auth → "Require a security reviewer"). More are added for blast radius ≥ 50 (canary rollout), unlinked commits > 30% (segregation of duties), breaking changes (notify consumers), missing notes, low confidence and drafts. Failing tests put "Fix the N failing tests and upload passing results" first.

### Test results from CI (v1.4.0)

`ReleaseContext.tests` holds the latest uploaded results per suite for the change's commits (`docs/TEST_RESULTS.md`): for a release, the window's commits (the newest commit with results wins, per suite); for a PR, its commits and head commit. When nothing was uploaded the field is absent, and no test rule fires; repositories without uploads score as before. The results are part of `inputHash`, so an upload that changes them creates a new assessment and earlier approvals no longer apply. `signals.testResults` keeps the totals (suites, tests, failed, skipped, average line coverage) for policies (`tests-passed`), methodology rules (`tests_failed`, `line_coverage`) and analytics.

---

## 5. Determinism & reproducibility

- `assessRelease` is a **pure function**. It uses no `Date.now()` (timing comes from the release's own timestamp), no randomness and no I/O.
- Ties are broken by stable keys: timestamp, then number/sha, then rule key.
- `input_hash` = SHA-256 over the engine version and every input field. **Same hash ⇒ same assessment.** Auditors can re-run any assessment and compare.
- Changing a weight means bumping `ENGINE_VERSION`. Every release is then re-assessed on the next run, and `engine_version` is stored on each assessment.

---

## 6. Storage

```
releases 1──1 release_assessments 1──< assessment_explanations
              (scores, levels, summaries,      (dimension, rule_key, label, points,
               conditions, strategy, signals,   max_points, rationale, evidence JSON)
               attributed PRs/commits, hash)
```

Both tables cascade when a release or repository is deleted. The existing `GET /api/repositories/:id/releases` now also returns `risk_score`, `risk_level` and `recommendation`.

## 7. API (on the existing repositories API)

| Method | Endpoint | Returns |
|---|---|---|
| GET | `/api/repositories/:id/assessments` | One row per release: scores, levels, recommendation, summary |
| POST | `/api/repositories/:id/assessments` | Re-assess all releases. Body `{ "force"?: boolean }` |
| GET | `/api/repositories/:id/releases/:releaseId/assessment` | Full assessment, explanations grouped by dimension, attributed PRs/commits, signals |

Example (abridged):

```json
{
  "assessment": {
    "tagName": "v4.12.0",
    "summary": "v4.12.0 (minor release) ships 5 merged PRs and 7 commits from 3 authors over 9.4 days since v4.11.0. Main themes: payments & financial flows, …",
    "risk": { "score": 69, "level": "High",
      "explanations": [
        { "key": "risk.change.migration", "label": "Database migrations", "points": 12, "maxPoints": 18,
          "rationale": "1 change matched. Schema changes are stateful…",
          "evidence": [{ "kind": "pull", "ref": "#102", "title": "feat(db): migrate ledger_entries to partitioned table" }] }
      ] },
    "recommendation": { "decision": "Delay", "conditions": ["Reschedule to a Tuesday–Thursday business-hours window…", "Verify the down-migration…"] }
  }
}
```

## 8. Risk Explanation v2 (narrative layer)

`lib/engine/narrative.ts` (narrative v2.0.0) turns each assessment into audience-ready text for the **CTO, Release Manager, Auditor and Compliance Officer**. It's deterministic: it only rephrases the engine's scores, rule explanations and evidence, so it invents no facts and the same input always gives the same wording.

| Section | Contents | Primary reader |
|---|---|---|
| **Executive summary** | Headline (repo, tag, risk, decision), 4-sentence brief, bottom line | CTO |
| **Technical summary** | Scope, change areas with counts, components, breaking/destructive changes, plus a facts table (window, version change, PR/commit/author counts, unlinked commits, flags/tests, publish time) | Release Manager, engineering |
| **Business impact** | Level and score, affected areas with plain-language consequences, **indicative control areas** (e.g. PCI DSS change control, SOX ITGC, ISO 27001 A.8.9/A.8.13/A.8.32, SOC 2 CC6) | CTO, Compliance |
| **Risk contributors** | Every positive risk rule, ranked: points, % share, rationale, evidence (PR #s / commit SHAs) | All |
| **Mitigating factors** | Mitigations present (flags, tests, small batch, pre-release) **and missing mitigations** (no flags on high-impact changes, no tests, no reversible migration plan, unreviewed commits, missing notes) | Release Manager |
| **Deployment strategy** | Approach (Standard / Canary / Phased canary / Hold), window, **required approvals** by change type (Security, DBA, Finance ops, SRE, API owner, CAB), pre-deployment checklist, rollout steps, metrics to monitor, go/no-go criteria | Release Manager |
| **Rollback recommendation** | Complexity, estimated time-to-recover band, rollback triggers, ordered steps, prerequisites (snapshot, rehearsed down-migration), **point of no return** | Release Manager, SRE |
| **Audit narrative** | Formal paragraphs (Scope, Method, Findings, Control observations, Decision), a **control observations** table, and a reproducibility statement with the input hash | Auditor, Compliance |
| **Audience briefs** | 4 bullets each for CTO, Release Manager, Auditor, Compliance Officer | Each |

### Control observations

| Control | Satisfied when | Otherwise |
|---|---|---|
| Changes reviewed through pull requests | Every commit traces to a merged PR | **Exception**, listing the unlinked commits |
| Adequate review time | No PR merged less than 1 h after opening | **Exception** |
| Change documentation | PRs have descriptions and the release has notes | **Exception** |
| Testing evidence | Uploaded tests all passed, or test changes present | **Action required** when uploaded tests failed; **Not evidenced** when there are neither test changes nor results |
| Segregation of duties | Always **Not evidenced**: reviewer/approver identities aren't in the imported data, so the report says so instead of guessing | |
| Rollback plan | Rollback complexity < 50 | **Action required** |
| Emergency change procedure | Only when hotfix/urgent markers are present | **Action required** |

### Storage and export

- Stored as JSON in `assessment_narratives` (1:1 with `release_assessments`, cascading).
- `GET /api/repositories/:id/releases/:releaseId/assessment` returns it as `assessment.narrative`.
- `GET …/assessment?format=markdown` returns a Markdown document for the change record or evidence pack. Sample (fixture data): [`docs/examples/risk-explanation-v2.sample.md`](./examples/risk-explanation-v2.sample.md).
- Engine bumped to **1.1.0**, so every release is re-assessed (and gets a narrative) on the next import or `POST /assessments`.

> Control-area references are indicative mappings to help reviewers. They are not a compliance determination.

## 9. Pull-request mode (v1.2.0)

The GitHub Action (`.github/workflows/releaseiq-review.yml`) assesses each open PR as a release candidate (`lib/engine/pr.ts`, `kind: "pull_request"`):
- The window runs from the latest GitHub release to the PR. The PR's own commits count as reviewed and their messages join the PR's text.
- Timing, cadence and fast-merge rules are skipped: they apply when a release is deployed, not while a PR is reviewed.
- "No release notes" becomes "No PR description".

### Text hygiene (v1.3.0)

Found by Release Steward reviewing its own first PR (JCel-C/ReleaseIQ#1), where a one-file config change was scored as touching auth, API contracts and dependencies:
- **Commit trailers, bot footers and URLs are ignored** (`Co-Authored-By:`, `Signed-off-by:`, `Generated with …`, links).
- **Auth no longer matches "author" or "authored".** It matches auth, authn/authz, authentication, authorization, OAuth, SSO, sessions, tokens and similar terms.
- **What a change *is* counts fully; a description counts only on repeated mentions.** Title, labels, branch and commit messages are primary text. A PR description adds a category only when it mentions it **at least twice**, so a passing "uses the GitHub API" doesn't make a PR an API change.
- **"Tests" as a mitigation** comes from titles and commits (e.g. `test: …`), not from prose like "41 tests pass".
- **The dependency rule** matches upgrades and bumps (bump, upgrade, renovate, dependabot, "update dependencies"), not a mention of the word "dependencies".

Regression tests: `tests/pr.test.mts` ("regression PR #1", "real signals still count").

## 10. Known limitations (v1) and how to improve

| Limitation | Effect | Improvement |
|---|---|---|
| No per-file diffs or line counts in the imported data | Classification is text-based. Confidence carries −10 | Import PR files (paths + additions/deletions) and classify by path (`db/migrations/**`, `infra/**`) |
| Regex classification | Possible false positives/negatives on vague titles | Add path rules. Optionally have an LLM explain the result (never score it) |
| Timing uses UTC | Weekend/out-of-hours rules may be off for other time zones | Per-repository time zone setting |
| Commit import limit | Older windows can be truncated (flagged in confidence) | Raise `IMPORT_MAX_COMMITS` |
| Weights are expert-set | Not yet calibrated on outcomes | Record incidents and rollbacks per release, then fit weights (logistic regression) and ship as a new engine version |
