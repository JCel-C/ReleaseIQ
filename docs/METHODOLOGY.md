# Delivery methodologies and cost of failure

## Methodologies

Each repository can follow one of eight delivery methodologies. ReleaseIQ checks every pull request and release against that methodology's practices and shows a **conformance** score (0–100%) on Release Details and AI Analysis. Conformance is shown next to the risk score and **never changes it**, so risk stays comparable across teams.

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

**Where the methodology comes from** (first found wins): set for the repository in ReleaseIQ (Services page, admins) → `methodology:` in the repository's `.releaseiq.yml` → the workspace default.

```yaml
# .releaseiq.yml
service: payments-api
methodology: scrum        # scrum | kanban | tdd | bdd | devops | trunk | waterfall | safe
```

**Policy presets.** Each methodology has a preset for the workspace's policies (Methodologies page → Apply policy preset, admins). Policies are shared by every repository; each change is audited.

Code: `lib/methodology.ts` (pure), `lib/workspace.ts` (settings), `lib/live/insights.ts`.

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
