# Jira and Azure DevOps (linked work)

Release Steward links every release and pull request to the epics, features, stories, tasks and bugs it delivers.

## How references are found

Work item keys in pull request **titles, descriptions and branch names**, and in **commit messages**:

| Tracker | Written as |
|---|---|
| Jira | `PAY-1182`, `[PAY-1182]`, `feature/PAY-1182-retries`, `https://acme.atlassian.net/browse/PAY-1182` |
| Azure Boards | `AB#1234` (GitHub ↔ Azure Boards syntax), `https://dev.azure.com/acme/Payments/_workitems/edit/1234` |

Things that only look like Jira keys are ignored (`UTF-8`, `SHA-256`, `ISO-27001`, `CVE-2024-…`, `HTTP-2`…). Set **project keys** on the Jira connector to recognise only your projects.

A release's references are those of the pull requests and commits attributed to it; a pull request's are its own. This works without a connector.

## Connectors (Inventory → Connectors, admins)

| Tracker | URL | Credentials | API |
|---|---|---|---|
| Jira Cloud | `https://your-company.atlassian.net` | account email + API token (id.atlassian.com → Security → API tokens) | REST v3, Basic auth |
| Jira Data Center | your Jira base URL | personal access token, email empty | REST v2, Bearer |
| Azure DevOps | `https://dev.azure.com/your-org` | personal access token, **Work Items (Read)** scope | REST 7.1, Basic `:PAT` |

Read-only. Tokens are encrypted with `SESSION_SECRET`, never returned by the API or written to the audit log. **Test connection** makes one read-only call (`/myself` or `/_apis/projects`).

**Fetching.** After each GitHub sync (and on **Refresh all work items now**), Release Steward fetches the items referenced by the repository's 200 most recent pull requests and commits, then walks up their parents (sub-task → story → epic in Jira; task → user story → feature → epic in Azure DevOps), at most 150 items per run, each cached for 10 minutes. A tracker error is recorded on the connector and never fails the sync. Items that don't exist or aren't visible are shown as "not found".

## Where it shows

- **Linked work** card on Release Details and AI Analysis: the epic → feature → story → task tree with type, status and link; how many pull requests reference a work item; pull requests that don't; references that couldn't be resolved and why.
- **Policy** "Changes linked to work items" (off by default): the share of pull requests that must reference a work item. Switched on by the Scrum (warn, 80%), BDD (warn, 100%), Waterfall (block, 100%) and SAFe (block, 90%) presets.
- **Methodology** practice "Work traced to stories" in Scrum, BDD, Waterfall and SAFe.

Code: `lib/workitems/refs.ts` (pure), `connectors.ts`, `links.ts`, `tree.ts`, `demo.ts`. Tests: `tests/workitems.test.mts`.

## Sprints and fix versions

Each fetched item's fix versions and sprints (Jira) or iteration (Azure DevOps) are saved too. They feed **Release readiness**: see `docs/READINESS.md`.
