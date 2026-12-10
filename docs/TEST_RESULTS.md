# Test results and coverage from CI

Your pipeline uploads its test report, and its coverage report if it has one, after the tests run. Release Steward stores the numbers against the commit. The change those commits belong to (an open pull request or a release) is then scored with them:

- **Failing tests** add 12 points, plus 2 for each further failure, up to 20. They also **delay** the change until a passing run is uploaded. The failing test names are the evidence.
- **Low coverage** adds 6 points below 40% line coverage, or 3 points below 60%.
- **All tests passed** takes off 4 points, or 6 with at least 80% line coverage.
- **More than 20% of tests skipped** lowers confidence by 5.
- The **Testing evidence** control in the audit narrative and the CAB packet uses the results.

Repositories that don't upload anything score as before.

## Set it up

1. An admin opens **Connectors → Test results and coverage**, names a token (for example "payments CI") and copies it. It's shown once. Release Steward keeps only a SHA-256 of it.
2. Save it as a secret in your CI, for example `RELEASEIQ_UPLOAD_TOKEN`.
3. Add an upload step after your tests, which runs even when the tests fail.

### GitHub Actions

```yaml
      - name: Upload test results to Release Steward
        if: always()   # also when tests fail
        env:
          RELEASEIQ_TOKEN: ${{ secrets.RELEASEIQ_UPLOAD_TOKEN }}
          SHA: ${{ github.event.pull_request.head.sha || github.sha }}
        run: |
          curl -fsS -X POST -H "Authorization: Bearer $RELEASEIQ_TOKEN" \
            --data-binary @junit.xml \
            "https://releaseiq.example.com/api/ci/test-results?repository=$GITHUB_REPOSITORY&sha=$SHA&suite=unit&run_url=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
          curl -fsS -X POST -H "Authorization: Bearer $RELEASEIQ_TOKEN" \
            --data-binary @coverage/cobertura-coverage.xml \
            "https://releaseiq.example.com/api/ci/test-results?repository=$GITHUB_REPOSITORY&sha=$SHA&suite=unit"
```

On `pull_request` events, `github.sha` is GitHub's temporary merge commit. Send the PR's **head** commit instead, as above, so the results match the pull request.

### Other CI tools

Any tool that can run `curl` works. Send the commit the pipeline built:

| Tool | Commit SHA | Repository |
|---|---|---|
| Azure Pipelines | `$(Build.SourceVersion)` | `owner/name` of the GitHub repository |
| GitLab CI | `$CI_COMMIT_SHA` | `owner/name` of the GitHub repository it mirrors |
| Jenkins | `$GIT_COMMIT` | `owner/name` |
| AWS CodeBuild | `$CODEBUILD_RESOLVED_SOURCE_VERSION` | `owner/name` |

## The endpoint

`POST /api/ci/test-results`, with the header `Authorization: Bearer riq_up_…`. The request body is the report file.

| Query | Required | |
|---|---|---|
| `repository` | yes | `owner/name`, connected to your organisation |
| `sha` | yes | The full 40-character commit SHA |
| `suite` | no | One name per test job: `unit`, `integration`, `e2e`. Default `default` |
| `format` | no | `auto` (default), `junit`, `cobertura`, `jacoco`, `lcov`, `istanbul` |
| `run_url` | no | Link to the CI run (https) |

Replies:

- **201** with the parsed numbers.
- **401**: the token is missing or revoked.
- **402**: the organisation is read-only.
- **404**: the repository isn't connected.
- **413**: the report is over 10 MB.
- **422**: the report can't be read.
- **429**: rate limit, 300 per 10 minutes per IP.

A new upload for the same repository, commit, suite and kind (tests or coverage) replaces the old one. After an upload, Release Steward re-scores the repository in the background, including the open pull requests on that commit.

### Formats

| Kind | Format | Typical source |
|---|---|---|
| Tests | **JUnit XML** | Jest/Vitest `junit` reporter, `pytest --junitxml`, Maven Surefire, Gradle, `go-junit-report`, PHPUnit, .NET (`JunitXml.TestLogger`) |
| Coverage | **Cobertura XML** | coverage.py `coverage xml`, Istanbul `cobertura`, coverlet, gcovr |
| Coverage | **JaCoCo XML** | Maven/Gradle JaCoCo plugin (report-level `LINE` and `BRANCH` counters) |
| Coverage | **LCOV** | Istanbul `lcov`, c8, `genhtml` inputs |
| Coverage | **Istanbul json-summary** | `coverage-summary.json` |

Only numbers are kept: tests, failures (failures plus errors), skipped, duration, lines and branches covered, and the first 20 failing tests (name, class, message). The file itself isn't stored.

## Which results count

Results are matched to the commits a change is made of. This is the same list the Pipelines card uses.

- **Pull request:** its commits and head commit. The head commit's results win.
- **Release:** the commits in its window. For each suite, the newest commit with results wins.

Tests and coverage uploaded under the same suite for the same commit are combined. Results are part of the assessment's input hash. An upload that changes them creates a new assessment, and approvals given for the old one no longer apply. That's intended: the evidence changed.

## Policy and methodologies

- **Tests passed in CI** (`tests-passed`, off by default): it fails when uploaded tests failed. Its options:
  - **Require uploaded test results** (default yes): fail when no results were uploaded.
  - **Minimum line coverage** (default 0, meaning no minimum).

  The TDD preset switches it on as a warning, without requiring results.
- Methodology rules can use the metrics **Failing tests in CI** (`tests_failed`) and **Line coverage from CI** (`line_coverage`).

## Security and data

- Upload tokens can only send results for repositories connected to the organisation. They can't read anything.
- Tokens are stored as SHA-256 hashes. Revoking a token takes effect at once, and use is recorded (`last used`).
- Every upload is audited as `tests.uploaded`, with the actor `ci:<token name>`. Token changes are audited as `tests.token.created` and `tests.token.revoked`.
- `test_reports` and `upload_tokens` are in the privacy scope: exported (without token hashes) and deleted with the organisation.
- The secret scanner recognises `riq_up_` tokens, so one pasted into code fails CI.

## Code

| Where | What |
|---|---|
| `lib/testresults/parse.ts` | Parsers and format detection (pure, no dependencies) |
| `lib/testresults/store.ts` | Tokens, `ingestReport`, `suitesFor`, `testEvidenceFor`, `changeTests`, `recentUploads` |
| `lib/engine/scoring.ts`, `narrative.ts` | The rules and the testing control |
| `lib/engine/context.ts`, `lib/live/sync.ts` | Loading results for releases and PRs |
| `app/api/ci/test-results/route.ts` | The upload endpoint |
| `app/api/testresults/tokens` | Token management (admins) |
| `components/insights/TestsCard.tsx`, `components/connectors/TestUploads.tsx` | UI |
| `tests/testresults.test.mts` | Tests |
