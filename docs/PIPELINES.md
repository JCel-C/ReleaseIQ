# Pipelines (CI/CD)

Release Steward finds the CI/CD runs that built, tested and deployed every release and pull request, shows their stages and results and the environments the change reached, and can block a release whose pipeline didn't pass.

## How runs are matched

By **commit SHA**. A pull request is made of its head commit (and its merge commit once merged); a release is made of every commit attributed to it plus the merge commits of its pull requests. A run belongs to a change when its source commit is one of those.

Each sync looks for runs whose commit is one of the workspace's tracked commits (the 400 most recent commits, PR heads and merge commits). Unmatched runs are skipped without further calls; stage detail is fetched only for matched runs, at most 12 per tool per sync, and runs that finished with stages already cached are not fetched again.

## Tools

| Tool | Set-up | What is read | Commit | Stages | Environment |
|---|---|---|---|---|---|
| GitHub Actions | none (uses the GitHub sign-in) | `actions/runs` (50 latest), jobs; `deployments` + statuses | `head_sha` / deployment `sha` | jobs | deployment environment; workflows named like *deploy* |
| AWS CodePipeline | access key, region | `ListPipelines` → `ListPipelineExecutions` → `ListActionExecutions` | `sourceRevisions[].revisionId` | stages (actions grouped, worst status) | stage names (`Deploy-Production` → production) |
| AWS CodeBuild | same key | `ListProjects` → `ListBuildsForProject` → `BatchGetBuilds` | `resolvedSourceVersion` | build phases | none |
| AWS CodeDeploy | same key | `ListApplications` → `ListDeploymentGroups` → `ListDeployments` → `BatchGetDeployments` | `revision.gitHubLocation.commitId` | none | deployment group name |
| Azure Pipelines | organisation URL, PAT with **Build (Read)**, optional projects | `_apis/build/builds` (50 latest per project), `timeline` | `sourceVersion` | timeline records of type Stage | stage names |
| Jenkins | URL, user + API token, job names (`folder/job`) | `job/…/api/json` (25 latest builds) and `wfapi/describe` | `lastBuiltRevision.SHA1` | Pipeline stages | jobs named like *deploy* / *release* |
| GitLab CI | URL (GitLab.com by default), token with `read_api`, project paths | `projects/:id/pipelines` (50 latest), jobs | `sha` | job stages (worst status) | a successful job's `environment` |

Statuses are normalised to passed, failed, running, cancelled or not run (for example `partiallySucceeded` and Jenkins `UNSTABLE` count as failed). Environments are normalised to development, QA, UAT, staging, pre-production and production where the name says so.

### AWS: read-only IAM policy

Release Steward signs AWS requests itself (Signature Version 4, no SDK) against `https://{codepipeline|codebuild|codedeploy}.{region}.amazonaws.com`. Create a dedicated IAM user and attach:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReleaseStewardReadPipelines",
      "Effect": "Allow",
      "Action": [
        "codepipeline:ListPipelines",
        "codepipeline:ListPipelineExecutions",
        "codepipeline:ListActionExecutions",
        "codebuild:ListProjects",
        "codebuild:ListBuildsForProject",
        "codebuild:BatchGetBuilds",
        "codedeploy:ListApplications",
        "codedeploy:ListDeploymentGroups",
        "codedeploy:ListDeployments",
        "codedeploy:BatchGetDeployments"
      ],
      "Resource": "*"
    }
  ]
}
```

The Connectors page shows the same policy with a copy button. Release Steward cannot start, stop, change or approve anything with it. To limit it further, replace `"Resource": "*"` with the ARNs of the pipelines, projects and applications Release Steward should see.

## Connectors (Inventory → Connectors → Pipelines, admins)

Secrets are encrypted with `SESSION_SECRET` and never returned by the API or written to the audit log; the AWS key ID is shown masked (`AKIA…MPLE`). **Test connection** makes read-only calls only. Connectors are polled at most every 3 minutes; **Refresh pipeline runs now** forces it. A tool's error is recorded on its connector and never fails the GitHub sync; cached runs are kept.

| Route | |
|---|---|
| `GET /api/pipelines/connectors` | connectors (no secrets) and the AWS policy |
| `POST /api/pipelines/connectors` | `{ provider: "aws"\|"azure"\|"jenkins"\|"gitlab", baseUrl?, username?, secret?, region?, projects? }` (admins; omit `secret` to keep the stored one) |
| `DELETE /api/pipelines/connectors/:provider` | disconnect and drop cached runs (admins) |
| `POST /api/pipelines/connectors/:provider/test` | check credentials (admins) |
| `POST /api/pipelines/refresh` | fetch runs now (admins) |

## Where it shows

- **Pipelines** card on Release Details and AI Analysis: each run with tool, pipeline, kind (pipeline, build, deploy), commit, stages and result, and the environments reached (for example Staging → Production).
- **Policy** "Pipeline passed before release" (off by default): judges the latest run of every pipeline for the change. Any failed → fail; any running → pending (the gate waits); cancelled or unfinished → fail; no run → fail if *Require at least one pipeline run* is 1, otherwise not applicable. Not applicable in the PR review Action, which doesn't see pipelines. Presets: DevOps, trunk-based and TDD (block, run required), Waterfall (block), Scrum (warn).
- **Methodology** practice "Automated pipeline passed" in DevOps, trunk-based and TDD conformance.
- **Demo data:** each Contoso Bank team uses a different tool (AWS for payments and notifications, GitHub Actions, Azure Pipelines, Jenkins, GitLab), so the demo shows them all.

Code: `lib/pipelines/types.ts` (pure), `sigv4.ts`, `providers.ts`, `store.ts`, `demo.ts`; `components/insights/PipelinesCard.tsx`; `components/connectors/PipelineConnectors.tsx`. Tests: `tests/pipelines.test.mts` (SigV4 against AWS's published example, every provider faked).

Test results and coverage aren't read from pipeline runs; pipelines upload them to Release Steward. See `docs/TEST_RESULTS.md`.
