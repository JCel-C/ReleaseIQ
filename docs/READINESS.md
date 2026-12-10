# Release readiness (sprints, fix versions, iterations)

**Release readiness** (Overview → Release readiness, `/readiness`) answers "is this sprint or version ready to ship?" from the changes that carry its work, not from the board alone.

## What it shows

| Tracker | Plans |
|---|---|
| Jira | **Fix versions** (`fixVersions`) and **sprints** (the Jira Software sprint field, found per site from `/rest/api/{2,3}/field`) |
| Azure DevOps | **Iterations** (`System.IterationPath`), with start and finish dates from the project's iteration nodes |

For one plan:

- every work item in it, to do first, with its status
- the **pull requests** that reference the item or any of its sub-items (a PR for sub-task `PAY-4` counts for story `PAY-3`), each with its risk score, recommendation, policy gate, pending approvals and failing tests, and the release it shipped in
- the **releases** that shipped that work, plus a release whose tag matches a fix version's name (`v2.4.0` for version `2.4.0`)
- a verdict, a progress bar, days left, and the reasons behind the verdict

## The verdict (`lib/readiness/compute.ts`, pure)

Readiness is about what's still to ship, so only **open** pull requests are gated; releases are already published and are listed with their gate for reference.

| Verdict | When |
|---|---|
| **Not ready** | a linked open change is **blocked** by a policy gate, Release Steward recommends **Block**, its tests fail, or the end date (release date for a version) has passed with items not done |
| **At risk** | approvals pending, a gate needs action, Release Steward recommends **Delay**, a change is High or Critical risk, or items are open with two days or less to go |
| **Ready** | none of the above |
| **Done** | the sprint is closed or the version released |
| **No items** | nothing listed yet: press **Refresh** |

Notes (they don't change the verdict): items not done yet, items in progress without a pull request, changes merged and waiting for a release, and done stories, bugs and tasks with no linked pull request (fine for non-code work).

## Where the data comes from

- **While fetching work items** (after every GitHub sync), each item's fix versions and sprints (Jira) or iteration (Azure DevOps) are saved, so the plans your code touches appear on their own.
- **Discovery** (Refresh, and at most every 6 hours after a sync): each Jira project's versions (the connector's project keys, or the projects seen in fetched items), unreleased and released in the last 60 days; each Azure DevOps project's dated iterations that ended in the last 60 days or later.
- **Members** (Refresh on a plan, and after a sync for up to 5 active plans not refreshed in 30 minutes): every item in the plan, at most 300, from Jira search (`/rest/api/3/search/jql` on Cloud, `/rest/api/2/search` on Data Center, `fixVersion = <id>` or `sprint = <id>`) or a WIQL query on the iteration path.

All calls are read-only and use the same connector credentials as linked work. A tracker error never fails a sync. Tables: `work_item_plans`, `work_item_plan_members` (both in the data export and deleted with the organisation).

Pull requests updated in the last 365 days (up to 3,000) are matched against the plan's items. The top-bar repository picker narrows which repositories' changes count.

## Code

- `lib/workitems/planParse.ts`: pure parsing of versions, sprints (Cloud objects and Data Center strings) and iterations
- `lib/workitems/connectors.ts`: planning fields saved with each fetched item (`storeItems`, `recordPlans`)
- `lib/readiness/index.ts`: `listPlans`, `readinessFor`, `refreshPlan`, `discoverPlans`, `afterSync`
- `lib/readiness/compute.ts`: `assessReadiness` (pure); `lib/readiness/demo.ts`: Contoso Bank sample plans
- `app/(app)/readiness/page.tsx`, `components/readiness/ReadinessView.tsx`, `POST /api/readiness/refresh`
- Tests: `tests/readiness.test.mts`
