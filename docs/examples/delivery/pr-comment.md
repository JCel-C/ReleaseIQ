<!-- releaseiq-review -->
## Release Steward review: **Approve with conditions**

> Medium risk, driven by database migrations (+12), payments & financial flows (+8), destructive / one-way operations (+6). Deploy once 3 conditions are met.

| Risk | Confidence | Business impact | Blast radius | Rollback |
|---|---|---|---|---|
| **36/100** Medium | 50/100 Medium | High | Moderate | High |

**Top risk contributors**

- **Database migrations** (+12): 1 change matched. Schema changes are stateful. They can lock tables during deploy and are not undone by redeploying the previous version. _(#42)_
- **Payments & financial flows** (+8): 1 change matched. Touches money movement. Defects cause direct financial loss, and regulators expect evidence of control. _(#42)_
- **Destructive / one-way operations** (+6): Drops, renames, deletes or backfills can't be undone by redeploying. _(#42)_
- **Data processing & integrity** (+5): 1 change matched. Data jobs can corrupt or duplicate records, and redeploying doesn't undo writes that already happened. _(#42)_

**Mitigations found:** Small batch (-4), Test changes included (-1)

**Before merging / deploying**

- [ ] Verify the down-migration (or expand/contract plan) in staging before production.
- [ ] Run payment reconciliation checks during and after rollout.
- [ ] Snapshot affected tables and run jobs in dry-run mode first.

**Approvals suggested:** Engineering lead, Database owner / DBA, Finance operations, Data owner, Change Advisory Board

**Documents:** executive brief, CAB packet, email summary and audit evidence pack are attached to the [workflow run](https://github.com/contoso/payments-api/actions/runs/1) as artifacts.

<details><summary>Full assessment: technical summary, rollback plan, controls and audit narrative</summary>


> contoso/payments-api PR #42: Medium risk (36/100), Approve with conditions

Engine v1.2.0 · Narrative v2.0.0 · Input hash `119ca8c9bed1f3ed…`

## Executive summary

Release Steward assessed PR #42 of contoso/payments-api as medium risk (36/100) with medium confidence (50/100). The main risk drivers are database migrations, payments & financial flows and destructive / one-way operations. Business exposure is high, centred on payments & financial flows and data processing & integrity. Rollback complexity is high and the blast radius is moderate.

**Bottom line:** Approve, provided 3 conditions are met before deployment.

## Technical summary

PR #42 contains 1 merged pull request and 2 commits from 1 author, released 8.3 days after v1.4.0. Change areas: data processing & integrity (1), database migrations (1), payments & financial flows (1). Components touched: settlement. Destructive data operations in #42. Technical impact is high (53/100) and the blast radius is moderate (36/100).

| Fact | Value |
|---|---|
| Release window | 2026-11-20 10:00:00 UTC → 2026-11-28 18:10:00 UTC |
| Version change | v1.4.0 → PR #42 (unknown) |
| Pull requests / commits / authors | 1 / 2 / 1 |
| Commits without PR | 0 |
| Breaking / destructive changes | 0 / 1 |
| Feature-flagged / test changes | 0 / 1 |
| Published | 2026-11-28 18:10:00 UTC (Sat) |

## Business impact

Business impact is high (70/100). The release touches payments & financial flows, data processing & integrity and database migrations. If it fails, the most likely consequence is: incorrect amounts, duplicate or failed payments, and reconciliation breaks with direct financial loss.

- **Payments & financial flows:** Incorrect amounts, duplicate or failed payments, and reconciliation breaks with direct financial loss.
- **Data processing & integrity:** Corrupted or duplicated records that redeploying won't fix.
- **Database migrations:** Data inconsistency, or downtime while schemas change.

Relevant control areas (indicative):
- Data integrity & backup/restore (e.g. ISO 27001 A.8.13)
- Financial reporting & payment integrity (e.g. SOX ITGC, PCI DSS change control)
- Data integrity & processing accuracy

## Risk contributors

| # | Factor | Points | Share | Why |
|---|---|---|---|---|
| 1 | Database migrations | +12 | 34% | 1 change matched. Schema changes are stateful. They can lock tables during deploy and are not undone by redeploying the previous version. (evidence: #42) |
| 2 | Payments & financial flows | +8 | 22% | 1 change matched. Touches money movement. Defects cause direct financial loss, and regulators expect evidence of control. (evidence: #42) |
| 3 | Destructive / one-way operations | +6 | 17% | Drops, renames, deletes or backfills can't be undone by redeploying. (evidence: #42) |
| 4 | Data processing & integrity | +5 | 14% | 1 change matched. Data jobs can corrupt or duplicate records, and redeploying doesn't undo writes that already happened. (evidence: #42) |
| 5 | Commit volume | +2.1 | 6% | 2 commits since v1.4.0. Risk grows logarithmically with change volume. |
| 6 | Pull request volume | +1.5 | 4% | The pull request under review. |
| 7 | First-time contributors | +1 | 3% | maya hadn't committed to the default branch before this release window. |

## Mitigating factors

- **Small batch** (-4): Few changes, so it's easy to review, verify and roll back.
- **Test changes included** (-1): Tests were added or updated alongside the changes. (evidence: #42)

**Missing mitigations**
- No feature flags detected on high-impact changes. Put new behaviour behind a flag so it can be turned off without a redeploy.
- The migrations don't mention an expand/contract or reversible plan. Document the down-migration.

## Deployment strategy

**Approach:** Canary  
**Window:** Tuesday–Thursday, 08:00–14:00 UTC (10:00–16:00 SAST), with the owning team and on-call available. Avoid month-end and other peak-traffic periods.

**Required approvals**
- Engineering lead: standard peer approval for every release
- Database owner / DBA: schema migrations
- Finance operations: payment and financial flows
- Data owner: data processing changes
- Change Advisory Board: risk 36/100, business impact high

**Pre-deployment conditions**
- [ ] Verify the down-migration (or expand/contract plan) in staging before production.
- [ ] Run payment reconciliation checks during and after rollout.
- [ ] Snapshot affected tables and run jobs in dry-run mode first.

**Rollout**
1. Deploy to staging and run smoke tests.
2. Production canary at 10%, bake for 15 minutes.
3. Promote to 100% if the go/no-go criteria hold.

**Monitor**
- Database lock waits, replication lag and migration duration
- Payment success rate, settlement totals and reconciliation mismatches
- Job row counts versus expected, duplicate detection and data-quality checks
- Overall error rate and SLO burn rate against the pre-deploy baseline

**Go / no-go**
- Error rate within +0.5 percentage points of the baseline
- No sustained SLO burn above 2× during any bake period
- Zero reconciliation mismatches in the canary cohort
- Migration finished inside its expected duration with no lock timeouts

## Rollback recommendation

**Complexity:** High · **Estimated time:** 30–120 minutes (redeploy plus tested down-migration or data correction)

**Point of no return:** Once the destructive operations in #42 run in production, redeploying the previous version can't restore the data. Recovery then needs the pre-deploy snapshot.

**Roll back if**
- Error rate rises more than 1 percentage point above the baseline for 5 minutes
- SLO burn rate above 4× during any bake period
- Any reconciliation mismatch or duplicate payment

**Steps**
1. Redeploy v1.4.0 through the standard pipeline.
2. Run the tested down-migration for #42, or apply the forward-fix if the migration can't be reversed.
3. Check data integrity and restore affected tables from the pre-deploy snapshot if needed.
4. Confirm recovery against the go/no-go metrics and record the rollback in the change record.

**Prerequisites**
- [ ] The previous build artefact is still available in the registry
- [ ] Database snapshot taken immediately before deployment
- [ ] Down-migration rehearsed in staging

## Audit narrative

Scope. This record documents the automated pre-deployment risk assessment of release PR #42 of repository contoso/payments-api, published 2026-11-28 18:10:00 UTC. The assessment covers every merged pull request into the default branch (main) and every default-branch commit between the previous release v1.4.0 (2026-11-20 10:00:00 UTC) and this release: 1 pull request and 2 commits.

Method. The assessment was produced by the Release Steward Release Intelligence Engine, a deterministic rules engine with no machine-learned or generative scoring. 31 rule evaluations were recorded across six scoring dimensions. Each rule's contribution, rationale and supporting evidence (pull request numbers and commit identifiers) is recorded in the explanation log. The same inputs always produce the same result.

Findings. Risk was scored 36/100 (Medium) with 50/100 confidence (Medium). The largest contributors were database migrations (+12), payments & financial flows (+8) and destructive / one-way operations (+6). Business impact was assessed as high, technical impact as high, blast radius as moderate and rollback complexity as high. Confidence was limited by: small sample; window not fully imported; no file-level diff statistics.

Control observations. 6 controls were evaluated: 4 satisfied, 0 exceptions, 1 requiring action and 1 not evidenced in the imported data. Rollback plan: Rollback complexity is high. A documented, rehearsed rollback (see Rollback Recommendation) is needed before deployment.

Decision. The engine recommended "Approve with conditions" under rule rec.conditions (Thresholds met: risk 36 ≥ 35, rollback 70 ≥ 50). Conditions to meet before deployment: (1) Verify the down-migration (or expand/contract plan) in staging before production; (2) Run payment reconciliation checks during and after rollout; (3) Snapshot affected tables and run jobs in dry-run mode first. This recommendation supports, and does not replace, the approval decision of the accountable change approvers (Engineering lead, Database owner / DBA, Finance operations, Data owner, Change Advisory Board).

| Control | Status | Detail |
|---|---|---|
| Changes reviewed through pull requests | Satisfied | All 2 commits trace to 1 merged PR. |
| Adequate review time | Satisfied | No PRs merged less than an hour after opening. |
| Change documentation | Satisfied | PRs have descriptions and the release has notes. |
| Testing evidence | Satisfied | 1 change add or reference tests. (evidence: #42) |
| Segregation of duties (author ≠ approver) | Not evidenced | PR reviewer and approver identities aren't in the imported data, so this can't be verified here. Use the source-control audit log. |
| Rollback plan | Action required | Rollback complexity is high. A documented, rehearsed rollback (see Rollback Recommendation) is needed before deployment. |

Reproducibility: engine v1.2.0, narrative v2.0.0, input hash sha256:119ca8c9bed1f3ede398198e0951ad6440e36e84cc1fbe80670edb4e0bf1fa36. Re-running the engine on the same imported data gives an identical assessment.

## Audience briefs

**CTO**
- contoso/payments-api PR #42: Medium risk (36/100), Approve with conditions
- Approve, provided 3 conditions are met before deployment.
- Main business exposure: payments & financial flows. Incorrect amounts, duplicate or failed payments, and reconciliation breaks with direct financial loss.
- Rollback: high complexity, 30–120 minutes.

**Release Manager**
- Decision: Approve with conditions. Approach: Canary. Window: Tuesday–Thursday, 08:00–14:00 UTC (10:00–16:00 SAST), with the owning team and on-call available. Avoid month-end and other peak-traffic periods.
- Approvals needed: Engineering lead, Database owner / DBA, Finance operations, Data owner, Change Advisory Board.
- Before deploying: Verify the down-migration (or expand/contract plan) in staging before production. Run payment reconciliation checks during and after rollout. Snapshot affected tables and run jobs in dry-run mode first.
- Rollback trigger: Error rate rises more than 1 percentage point above the baseline for 5 minutes.

**Auditor**
- Evidence: 1 PR and 2 commits in the window 2026-11-20 10:00:00 UTC → 2026-11-28 18:10:00 UTC.
- Controls: 4 satisfied, 0 exceptions, 1 action required, 1 not evidenced.
- Every score traces to 31 recorded rule evaluations with evidence. The result can be reproduced from the input hash.
- Evidence limitations reduce confidence to 50/100. See the confidence explanations.

**Compliance Officer**
- Relevant control areas: Data integrity & backup/restore (e.g. ISO 27001 A.8.13); Financial reporting & payment integrity (e.g. SOX ITGC, PCI DSS change control); Data integrity & processing accuracy.
- 1 control item(s) need attention: rollback plan.
- Segregation of duties couldn't be verified from imported data. Confirm it in the source-control audit log.
- Recommendation "Approve with conditions" recorded by Release Intelligence Engine v1.2.0, ready for the change record and evidence pack.


</details>

<sub>RIQ-119CA8C9 · Release Steward Release Intelligence Engine v1.2.0: deterministic rules, every point explained · input `119ca8c9bed1`. Updated on every push to this PR.</sub>