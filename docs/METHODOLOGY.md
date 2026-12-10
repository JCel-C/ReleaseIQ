# Delivery methodologies and cost of failure

## Methodologies

Each repository follows a delivery methodology: one of eight built-ins, or **your organisation's own** (below). Release Steward checks every pull request and release against that methodology's practices and shows a **conformance** score (0–100%) on Release Details and AI Analysis. Conformance is shown next to the risk score and **never changes it**, so risk stays comparable across teams.

| Methodology | Practices checked |
|---|---|
| Agile (Scrum) | release every two weeks, ≤ 15 PRs per release, reviewed in PRs, PRs described, tests included, no reverts/hotfixes |
| Kanban | release weekly, ≤ 5 PRs, reviewed in PRs, stable |
| TDD | tests with every change, reviewed in PRs, ≤ 10 PRs, stable |
| BDD | acceptance criteria in every PR (≤ 10% undescribed), tests with every change, reviewed in PRs |
| DevOps / continuous delivery | release weekly, ≤ 5 PRs, risky changes behind feature flags, tests included, stable |
| Trunk-based development | release every three days, ≤ 3 PRs, feature flags, reviewed in PRs, tests included |
| Waterfall / V-model | sign-off before release, Mon–Thu 06:00–16:00 UTC window, every change documented, breaking changes as a major version, no rushed merges, tests included |
| SAFe | release-train cadence (two weeks), ≤ 20 PRs, sign-off, PRs described, stable |

Each practice is **met**, **partly met**, **missed** or **doesn't apply** (for example, the change window only applies to releases; cadence needs a previous release). The score is met = 1, partly = ½, averaged over the practices that apply. Levels: Conforms ≥ 80%, Partly ≥ 50%, Off track below.

**Where the methodology comes from** (first found wins): set for the repository in Release Steward (Services page, admins) → `methodology:` in the repository's `.releasesteward.yml` → the workspace default.

```yaml
# .releasesteward.yml
service: payments-api
methodology: scrum        # scrum | kanban | tdd | bdd | devops | trunk | waterfall | safe, or your own id/name, e.g. contoso-delivery
```

**Policy presets.** Each methodology has a preset for the workspace's policies (Methodologies page → Apply policy preset, admins). Policies are shared by every repository; each change is audited.

Code: `lib/methodology/` (engine, blocks, built-ins, schema: pure; `custom.ts` and `assign.ts`: storage and assignment), `lib/workspace.ts` (settings), `lib/live/insights.ts`.

## Your organisation's own methodology

Most enterprises deliver their own way: a named framework with stage gates (SIT, UAT, CAB…), roles that must sign off, and controls their auditors expect. Release Steward treats a methodology as **data**, so you can describe yours and every change is checked against it, by the same engine as the built-ins (which are written in the same format: `lib/methodology/builtins.ts`).

**Ways in** (Methodologies page, admins):
- **Build it** in the form: practices, stage gates, required sign-offs, policy preset, with live validation and a preview.
- **Start from a template**: any built-in ("Use as a template"), then change what's different.
- **Import YAML or JSON**: paste it in the YAML / JSON tab, or upload a file. Example: [`docs/examples/contoso-delivery.yml`](examples/contoso-delivery.yml).
- **API / CI**: `POST /api/methodologies` with `{ text }` or `{ definition }`; check a file without saving with `POST /api/methodologies/validate`; author it in your editor with the JSON Schema at `GET /api/methodologies/schema`; download any built-in as a starting file from `GET /api/methodologies/template/<id>?format=yaml`.

**Versions.** Every save publishes a new, immutable version (nothing changed = no new version). The latest is in use; earlier versions stay readable and downloadable, and each publish is audited with what changed ("added practice uat-first; now requires Change Advisory Board sign-off"). Release Details shows which version a change was checked against. Archiving hides a methodology (refused while a repository or the workspace default uses it); its history is kept, and saving it again brings it back as a new version.

**Plans.** Free trial: 1 custom methodology · Team: 3 · Business: 20 · Enterprise: unlimited.

### The definition

```yaml
id: contoso-delivery          # lowercase id; referenced as custom:contoso-delivery, or by id/name in .releasesteward.yml
name: Contoso Delivery Framework
short: CDF
summary: …
practices:                    # 1–40, each a building block with settings
  - { id: reviewed, use: peer-review, weight: 3 }
  - { id: traced, use: traced, params: { min: 1 } }
  - { id: newcomers, use: rule, name: New joiners pair, params: { metric: first_time_authors, max: 0 } }
gates:                        # optional, in order (up to 12)
  - { id: uat, name: UAT passed, requires: { environment: uat } }
  - { id: cab, name: CAB sign-off, requires: { approvals: [Change Advisory Board] } }
requiredApprovals: [Change Advisory Board]   # requested for every change, on top of the engine's
preset:                       # optional policy preset
  - { key: approvals-complete, mode: block }
```

**Building blocks** (`use:`):

| Block | Settings | Checks |
|---|---|---|
| `tests` | `strict` | changes come with tests (strict: every change) |
| `small-batch` | `max` | at most N pull requests per release (and ≤ 10 commits per PR) |
| `cadence` | `days` | a release at least every N days |
| `peer-review` | | every commit came through a pull request |
| `documented` | `maxUndocumented` (0–1) | pull requests have descriptions |
| `feature-flags` | | risky changes behind a flag |
| `no-rushed-merges` | | no pull request merged within minutes |
| `change-window` | `days` (0 = Sun … 6 = Sat), `startHour`, `endHour` | released inside the window (UTC) |
| `semver` | | breaking changes in a major version |
| `stability` | | no reverts or hotfixes |
| `approvals` | | all requested approvals given |
| `traced` | `min` (0–1) | share of PRs linked to a Jira / Azure Boards item |
| `pipeline` | | the latest CI/CD runs passed |
| `environment` | `environment` | deployed to (or beyond) an environment first |
| `role-approved` | `role` | a specific role approved this change |
| `rule` | `metric`, `max` or `min`, `tolerance` | your own limit on anything Release Steward measures |

**Measures for `rule`:** `pull_count`, `commit_count`, `author_count`, `first_time_authors`, `days_since_previous`, `unreviewed_commit_ratio`, `undocumented_ratio`, `fast_merges`, `reverts_and_hotfixes`, `breaking_changes`, `test_ratio`, `flagged_changes`, `traceability_ratio`, `pipeline_pass_ratio`, `published_hour_utc` (ratios are 0–1).

**Weights** (0.1–10, default 1) make a practice count more in the conformance score: the score is the weighted share of met (1) and partly met (½) practices that apply.

**Stage gates** are evaluated in order on Release Details and AI Analysis. Each requirement is met, waiting (pending) or blocked:
- `approvals`: roles that must approve (rejected → blocked);
- `environment`: deployed there, or to a later environment (development → qa → uat → staging → pre-production → production);
- `practices`: practice ids that must be met (missed → blocked; partly met → waiting);
- `traced`: share of PRs linked to work items;
- `pipeline`: latest pipeline runs passed (a failure → blocked).

The card shows every gate and **the stage reached** (the last gate passed in order). Gates are shown alongside conformance and don't change the risk score.

**Required approvals** (`requiredApprovals`) are requested automatically for every pull request and release in repositories that follow the methodology, with the reason ("Required by Contoso Delivery Framework (version 3) for every change"), and appear on the Approvals page like the engine's requests.

Roles must be Release Steward approval roles (Engineering lead, Security, Database owner / DBA, Data owner, Finance operations, Platform / SRE, API owner, Change Advisory Board). Validation explains every problem by field ("practices[2].params.min: must be between 0 and 1 (write 0.8 for 80%)").

## Cost of failure

For each change, using the dependency graph's blast radius:

```
if it fails = outage hours × (cost/h of the service + Σ likelihood × cost/h of each affected downstream service)
expected    = chance of failure × if it fails
worst case  = worst-case outage hours × (cost/h of the service + Σ cost/h of every downstream service)
```

- **Outage hours** = time to notice (15 min, worst 30 min) + the engine's rollback estimate (Low 6 min / 15 min · Medium 20 / 30 min · High 1 / 2 h · Very high 3 / 8 h).
- **Chance of failure** = the bad-outcome rate of similar past releases when at least 3 have a recorded outcome; otherwise a default per risk level: Low 1%, Medium 5%, High 18%, Critical 40%.
- **Cost per hour** = set per service on the Services page, else the workspace default by criticality (USD defaults: high 10,000, medium 2,500, low 500). External services (Stripe, Kafka…) are excluded: they don't go down because your release failed.
- **Currency**: USD by default; ZAR, EUR and GBP available. Changing it doesn't convert amounts.

Code: `lib/downtime.ts` (pure). Tests: `tests/methodology.test.mts`.
