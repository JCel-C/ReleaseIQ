# GitHub, CI, Docker and Release Steward reviewing itself

Release Steward lives in a public GitHub repository (JCel-C/ReleaseIQ). That is a deliberate choice: on GitHub's Free plan, required reviewers on the `production` environment and CodeQL code scanning only work on public repositories. Nothing secret is committed: settings live in Key Vault and `.env.local`, and `npm run scan:secrets` checks every change in CI. Making it private needs GitHub Pro (for required reviewers) and loses CodeQL unless the account has GitHub Code Security. Every change is built, tested and packaged, and **Release Steward reviews its own pull requests**.

## What runs on GitHub

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | push to `main`, every PR | `npm install` → `tsc --noEmit` → `npm test` (41 tests) → `next build` |
| `docker.yml` | every PR (build only), `main` and `v*` tags (build + push) | Builds the production image. Publishes `ghcr.io/<owner>/<repo>:latest`, `:sha-xxxxxxx` and `:1.2.3` for tags |
| `releaseiq-review.yml` | PR opened / updated / edited | Runs the Release Intelligence Engine on the PR (`scripts/review-pr.mts`) and posts **one** comment it keeps updated: verdict, scores, top risk contributors, mitigations, conditions, suggested approvers, and the full audit report (collapsed). Also written to the job summary |

The review uses only the built-in `GITHUB_TOKEN`, so there are no secrets to configure. To make a **Block** recommendation fail the check, set `RELEASEIQ_FAIL_ON_BLOCK: "true"` in `releaseiq-review.yml`. Add it as a required check in branch protection to enforce it.

## Run the image on your desktop (Docker)

```powershell
# only if the image package is private (it is public by default for this repository):
#   create a GitHub personal access token (classic) with read:packages, then:
docker login ghcr.io -u <your-github-username>

# run it (data persists in the releaseiq-data volume)
$env:RELEASEIQ_IMAGE = "ghcr.io/<owner>/releaseiq:latest"
docker compose pull
docker compose up -d
# → http://localhost:3000
```

Or build locally from source: `docker compose up -d --build`.

`.env.local` (next to `docker-compose.yml`) holds `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET` and `APP_URL=http://localhost:3000`. See `.env.example`.

## Connect Release Steward to its own repository

1. Open http://localhost:3000/connect → **Continue with GitHub**.
2. Select the Release Steward repository → **Connect** → **Import**.
3. Every GitHub release you publish is assessed, remembered (Release Memory) and compared with earlier releases. Add a `.releasesteward.yml` to describe dependencies for the graph.

## Day-to-day loop

```
branch → push → PR
          ├─ CI: types, tests, build
          ├─ Docker: image builds
          └─ Release Steward review comment: risk, recommendation, conditions, audit report
merge to main → image published to GHCR → docker compose pull && up -d on your desktop
tag vX.Y.Z → GitHub release → import in Release Steward → assessment + memory + similar releases
```

## Working from Visual Studio / VS Code on your laptop

```powershell
git clone https://github.com/<owner>/releaseiq.git
cd releaseiq
npm install
copy .env.example .env.local   # fill in the values
npm run dev                    # http://localhost:3000
npm test
```
