# Deployment protection

Release Steward can hold a GitHub Actions deployment until the change it ships has passed its policy gate. It uses GitHub's **custom deployment protection rules**: Release Steward is added as a rule on a GitHub environment (for example `production`), GitHub pauses every job that deploys there and asks Release Steward, and Release Steward answers **approve** or **reject**.

Release Steward doesn't run, start or change pipelines. It only answers the question GitHub asks. It's optional, off by default, and set per workspace.

## How a deployment is decided

1. A workflow job targets a protected environment. GitHub sends the `deployment_protection_rule` webhook with the commit, ref, environment and a callback URL.
2. Release Steward records a **deployment review** (`deployment_reviews`) and audits `deployment.requested`.
3. It matches the commit to an assessed change, in this order:
   1. a release whose tag is the deployment's ref (`v2.4.0`, `refs/tags/v2.4.0`)
   2. an open pull request whose head is the commit
   3. a release whose commits include it (the earliest one)
   4. a merged pull request whose merge commit it is (if Release Steward assessed it while open)
   5. any pull request whose head was the commit
4. It decides (`lib/deployments/decide.ts`, pure):

| Situation | Answer |
|---|---|
| Protection turned off, or the environment isn't in the workspace's list | approved (Release Steward doesn't hold it) |
| Policy gate **Compliant** | approved |
| Policy gate **Blocked** | rejected, naming the blocking policies |
| Gate needs approvals or other action | waiting |
| Still waiting after the longest wait (24 hours by default, 1–720) | rejected |
| No matching change, within 10 minutes | waiting (a sync runs straight away) |
| No matching change after 10 minutes | rejected, or approved if the workspace allows unmatched commits |

5. Release Steward answers GitHub by POSTing `{ environment_name, state, comment }` to the callback URL with an installation token. The comment (up to 1,000 characters) gives the change, its risk, the gate and a link to Release Details. It audits `deployment.approved` / `deployment.rejected` and publishes `governance.changed`.

Waiting reviews are checked again after every approval decision, policy change, settings change and sync, and every 2 minutes by the scheduler. So a deployment goes ahead within moments of the last approval.

If GitHub can't be reached, the answer is retried, up to 10 attempts. If GitHub says the run no longer waits (for example, it was cancelled), the review is marked **closed** and audited as `deployment.closed`.

A deployment for a repository no Release Steward workspace has connected is rejected straight away.

## Setting it up

1. **GitHub App** (once, by whoever runs Release Steward): on the app's page, set **Repository permissions → Deployments: Read and write** and tick the **Deployment protection rule** event. Organisations that already installed the app accept the new permission on GitHub (**Settings → GitHub Apps → Release Steward → Review request**).
2. **Release Steward** (an admin): **Organisation → Deployment protection**. Turn it on and list the environments to protect (leave the list empty to decide for every environment that has the rule). Choose what happens to commits Release Steward can't match, and the longest wait.
3. **GitHub** (a repository admin): **Settings → Environments → `production` → Deployment protection rules → Release Steward**, then save.

Custom deployment protection rules need the GitHub App (an OAuth App can't be added as a rule). GitHub limits environments and protection rules on private repositories for some plans; check GitHub's documentation on deployment environments for your plan.

## Where to see it

- **Organisation → Deployment protection:** the last 10 reviews.
- **Release Details:** a **Deployments** card with the reviews for that release or pull request, each linked to its Actions run.
- **Audit log:** `deployment.requested`, `deployment.approved`, `deployment.rejected`, `deployment.closed`, `deployments.settings`.

## Code

- `lib/deployments/decide.ts`: pure. `decideDeployment`, `parseCallbackUrl` (only `https://api.github.com/repos/<owner>/<repo>/actions/runs/<id>/deployment_protection_rule` for the event's own repository), `parseSettings`.
- `lib/deployments/index.ts`: `getProtection` / `saveProtection`, `handleProtectionRule` (webhook), `matchChange`, `reviewDeployment`, `reviewPending` (one workspace), `reviewAllPending` (scheduler), `listReviews`.
- Webhook: `app/api/webhooks/github/route.ts` (`deployment_protection_rule`). Settings: `GET/PUT /api/deployments/protection`. UI: `components/org/DeploymentProtection.tsx`, `DeploymentsCard` in `components/live/LiveReleaseDetail.tsx`.
- Tables: `deployment_protection`, `deployment_reviews` (in `lib/privacy/scope.ts`, so exports and deletions include them).
- Tests: `tests/deployments.test.mts` (fake GitHub: installation tokens and the callback).

## Security

- Webhooks are verified with `WEBHOOK_SECRET` like every other GitHub event.
- The callback URL must be GitHub's API, for the same repository as the event, so a forged event can't make Release Steward send a request elsewhere.
- Answers use the installation's own token for the repository owner; no personal token is used.
- AI output never feeds the decision. Only the deterministic score, policies and approvals do.
