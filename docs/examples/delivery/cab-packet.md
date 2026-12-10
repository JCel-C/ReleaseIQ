# Change Advisory Board packet: contoso/payments-api PR #42

| Field | Value |
|---|---|
| Change reference | RIQ-119CA8C9 |
| Change class | **Normal**: Risk 36/100 and recommendation "Approve with conditions" require CAB review. |
| Service / repository | contoso/payments-api |
| Version / change | PR #42 |
| Recommendation | **Approve with conditions** |
| Proposed window | Tuesday–Thursday, 08:00–14:00 UTC (10:00–16:00 SAST), with the owning team and on-call available. Avoid month-end and other peak-traffic periods. |
| Prepared | 2026-11-29 09:00:00 UTC by Release Steward (automated, deterministic) |
| Pull request | https://github.com/contoso/payments-api/pull/42 |

## 1. Change summary

PR #42 (pull request) ships 1 merged PR and 2 commits from 1 author over 8.3 days since v1.4.0. Main themes: data processing & integrity, database migrations, payments & financial flows. Highlights: #42 feat(settlement): migrate ledger_entries to partitioned table. Risk 36/100 (Medium), confidence 50/100. Recommendation: Approve with conditions.

## 2. Scope

| Fact | Value |
|---|---|
| Release window | 2026-11-20 10:00:00 UTC → 2026-11-28 18:10:00 UTC |
| Version change | v1.4.0 → PR #42 (unknown) |
| Pull requests / commits / authors | 1 / 2 / 1 |
| Commits without PR | 0 |
| Breaking / destructive changes | 0 / 1 |
| Feature-flagged / test changes | 0 / 1 |
| Published | 2026-11-28 18:10:00 UTC (Sat) |
| Components | settlement |

## 3. Risk assessment

| Dimension | Score | Level | Summary |
|---|---|---|---|
| Risk | 36/100 | Medium | Medium risk, driven by database migrations (+12), payments & financial flows (+8), destructive / one-way operations (+6). |
| Confidence | 50/100 | Medium | Medium confidence, limited by window not fully imported and small sample. |
| Business impact | 70/100 | High | Affects payments & financial flows and database migrations. Touches money movement. Defects cause direct financial loss, and regulators expect evidence of control. |
| Technical impact | 53/100 | High | 1 change with database migrations, data processing & integrity. |
| Blast radius | 36/100 | Moderate | 1 component affected (settlement). |
| Rollback complexity | 70/100 | High | High complexity. Redeploy v1.4.0 for the application. Schema/data changes need the tested down-migration or a forward-fix. |

**Risk contributors**

| # | Factor | Points | Evidence |
|---|---|---|---|
| 1 | Database migrations | +12 | #42 |
| 2 | Payments & financial flows | +8 | #42 |
| 3 | Destructive / one-way operations | +6 | #42 |
| 4 | Data processing & integrity | +5 | #42 |
| 5 | Commit volume | +2.1 | n/a |
| 6 | Pull request volume | +1.5 | n/a |
| 7 | First-time contributors | +1 | n/a |

**Mitigations:** Small batch (-4); Test changes included (-1)

**Missing mitigations**

- No feature flags detected on high-impact changes. Put new behaviour behind a flag so it can be turned off without a redeploy.
- The migrations don't mention an expand/contract or reversible plan. Document the down-migration.

## 4. Business impact

Business impact is high (70/100). The release touches payments & financial flows, data processing & integrity and database migrations. If it fails, the most likely consequence is: incorrect amounts, duplicate or failed payments, and reconciliation breaks with direct financial loss.

Control areas (indicative):
- Data integrity & backup/restore (e.g. ISO 27001 A.8.13)
- Financial reporting & payment integrity (e.g. SOX ITGC, PCI DSS change control)
- Data integrity & processing accuracy

## 5. Implementation plan

**Approach:** Canary

1. Deploy to staging and run smoke tests.
2. Production canary at 10%, bake for 15 minutes.
3. Promote to 100% if the go/no-go criteria hold.

**Monitor during rollout**

- Database lock waits, replication lag and migration duration
- Payment success rate, settlement totals and reconciliation mismatches
- Job row counts versus expected, duplicate detection and data-quality checks
- Overall error rate and SLO burn rate against the pre-deploy baseline

**Go / no-go criteria**

- Error rate within +0.5 percentage points of the baseline
- No sustained SLO burn above 2× during any bake period
- Zero reconciliation mismatches in the canary cohort
- Migration finished inside its expected duration with no lock timeouts

## 6. Backout plan

**Complexity:** High · **Estimated time to recover:** 30–120 minutes (redeploy plus tested down-migration or data correction)

**Point of no return:** Once the destructive operations in #42 run in production, redeploying the previous version can't restore the data. Recovery then needs the pre-deploy snapshot.

**Trigger a backout if**

- Error rate rises more than 1 percentage point above the baseline for 5 minutes
- SLO burn rate above 4× during any bake period
- Any reconciliation mismatch or duplicate payment

**Steps**

1. Redeploy v1.4.0 through the standard pipeline.
2. Run the tested down-migration for #42, or apply the forward-fix if the migration can't be reversed.
3. Check data integrity and restore affected tables from the pre-deploy snapshot if needed.
4. Confirm recovery against the go/no-go metrics and record the rollback in the change record.

## 7. Pre-implementation checklist

- [ ] Verify the down-migration (or expand/contract plan) in staging before production.
- [ ] Run payment reconciliation checks during and after rollout.
- [ ] Snapshot affected tables and run jobs in dry-run mode first.
- [ ] The previous build artefact is still available in the registry
- [ ] Database snapshot taken immediately before deployment
- [ ] Down-migration rehearsed in staging

## 8. Approvals

| Role | Why required | Name | Decision | Date |
|---|---|---|---|---|
| Engineering lead | standard peer approval for every release |  |  |  |
| Database owner / DBA | schema migrations |  |  |  |
| Finance operations | payment and financial flows |  |  |  |
| Data owner | data processing changes |  |  |  |
| Change Advisory Board | risk 36/100, business impact high |  |  |  |

## 9. Control observations

| Control | Status | Detail |
|---|---|---|
| Changes reviewed through pull requests | Satisfied | All 2 commits trace to 1 merged PR. |
| Adequate review time | Satisfied | No PRs merged less than an hour after opening. |
| Change documentation | Satisfied | PRs have descriptions and the release has notes. |
| Testing evidence | Satisfied | 1 change add or reference tests. |
| Segregation of duties (author ≠ approver) | Not evidenced | PR reviewer and approver identities aren't in the imported data, so this can't be verified here. Use the source-control audit log. |
| Rollback plan | Action required | Rollback complexity is high. A documented, rehearsed rollback (see Rollback Recommendation) is needed before deployment. |

## 10. Recommendation

**Approve with conditions.** Deploy once 3 conditions are met.

The recommendation supports, and does not replace, the decision of the accountable approvers above.

_Source: Release Steward assessment RIQ-119CA8C9 · engine v1.2.0 · narrative v2.0.0 · input sha256:119ca8c9bed1f3ede398198e0951ad6440e36e84cc1fbe80670edb4e0bf1fa36_