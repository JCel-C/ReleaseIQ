# Deploying ReleaseIQ on your desktop (Docker + Cloudflare tunnel)

ReleaseIQ runs in Docker Desktop on your PC. A Cloudflare tunnel gives it a public HTTPS URL, so GitHub sign-in and GitHub webhooks can reach it. The dashboards update in real time.

```
GitHub ──webhook (push / pull_request / release)──► https://<random>.trycloudflare.com
                                                         │  Cloudflare tunnel (container "tunnel")
                                                         ▼
                                               ReleaseIQ (container "releaseiq", :3000)
                                    verify signature → incremental import → re-assess → score open PRs
                                                         │  in-process event bus
                                                         ▼
                              Browser ◄── Server-Sent Events (/api/live) ── Dashboard re-renders
```

- **Webhooks** make updates instant: a few seconds from a push or PR to the score on screen. ReleaseIQ creates the webhook on each repository when you connect it, and re-points it whenever the tunnel URL changes.
- **Background sync** every 2 minutes (`SYNC_INTERVAL_SECONDS`) is the safety net. It catches anything a webhook missed, including repositories where you lack admin rights to add a webhook.
- **Data** lives in the `releaseiq-data` Docker volume (SQLite). It survives restarts and rebuilds.

## 1. Prerequisites (once)

| Need | Check |
|---|---|
| Docker Desktop running | `docker version` shows a Server section |
| Git | `git --version` |
| This repository cloned | `git clone https://github.com/JCel-C/ReleaseIQ.git` then `cd ReleaseIQ` |
| Admin rights on the repos you'll demo | Needed for automatic webhooks; without them the 2-minute sync still works |

## 2. Start

In PowerShell, from the repository folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\start.ps1
```

The first run:

1. Creates `.env.local` with a generated `SESSION_SECRET` and `WEBHOOK_SECRET`. This file is never committed.
2. Builds the image and starts two containers: `releaseiq` and `tunnel`. The first build takes 3–5 minutes.
3. Waits for the public URL (`https://<words>.trycloudflare.com`).
4. Walks you through creating the **GitHub OAuth App**. A browser tab opens on GitHub; fill in:
   - **Homepage URL:** the public URL the script prints
   - **Authorization callback URL:** `<public URL>/api/auth/github/callback` (already on your clipboard)
   - Then **Register application → Generate a new client secret**, and paste the Client ID and secret into the script.
5. Restarts the app with those settings and opens ReleaseIQ in your browser.

**Always use the public URL**, not localhost, when you sign in. GitHub redirects back to the public URL.

| Command | What it does |
|---|---|
| `.\deploy\start.ps1` | Start, or restart after a reboot. Prints the URL and tells you if it changed. |
| `.\deploy\start.ps1 -Check` | End-to-end checks (section 3) |
| `.\deploy\start.ps1 -Status` | Containers and health |
| `.\deploy\start.ps1 -Logs` | Follow the app log (webhooks, syncs, URL changes) |
| `.\deploy\start.ps1 -Stop` | Stop. Data is kept. |
| `.\deploy\start.ps1 -Pull` | Use the CI-built image from GHCR instead of building. Needs `docker login ghcr.io` with a token that has `read:packages`. |

### About the URL

The free **quick tunnel** keeps its URL until the tunnel container restarts (PC reboot, Docker restart, `-Stop`). When it changes, `start.ps1` tells you and copies the new callback URL. Update the OAuth App's two URLs at github.com → Settings → Developer settings → OAuth Apps. Repository webhooks follow the new URL automatically.

For a **permanent URL**, use a named Cloudflare tunnel on a domain you own:
1. Cloudflare Zero Trust → Networks → Tunnels → Create.
2. Add a public hostname pointing to `http://releaseiq:3000`.
3. Put the token and hostname in `.env.local`: `TUNNEL_TOKEN=…` and `PUBLIC_URL=https://releaseiq.yourdomain.com`.
4. Re-run `start.ps1`. It switches to the `named` profile.

## 3. End-to-end checks

```powershell
.\deploy\start.ps1 -Check
```

| Check | Proves |
|---|---|
| App healthy on localhost | Container, Node server and SQLite |
| Public URL discovered | The app knows its own URL from the tunnel |
| Reachable through the tunnel | Cloudflare → container routing |
| GitHub OAuth configured | Sign-in will work |
| Signed webhook accepted / unsigned rejected | Webhook secret and signature verification, through the tunnel |
| Live stream requires sign-in | SSE endpoint up and protected |
| Background sync running | Scheduler started |

Then the full functional test, which takes about 10 minutes:

| # | Do | Expect |
|---|---|---|
| 1 | Open the public URL | Dashboard with the **Demo data** banner. The top bar pill says **Demo**. |
| 2 | **Connect** → Sign in with GitHub → approve | Back on Connect, signed in. Pill turns **Live** (green). |
| 3 | Select a repository you admin (e.g. `JCel-C/ReleaseIQ`) → Connect → Import | Import summary. A toast says "imported · N open PRs scored". |
| 4 | Dashboard | Banner gone. KPIs, open pull requests, recent releases and risk distribution show real data. |
| 5 | On GitHub: repo → Settings → Webhooks | A webhook to `<public URL>/api/webhooks/github` with a green tick on the latest delivery |
| 6 | Create a branch, push a commit and **open a PR** | Within seconds: toast "GitHub: PR #N opened", then "PR #N scored X/100". The PR appears in **Open pull requests** without a page reload. |
| 7 | Push another commit to the PR, e.g. one touching a migration or auth | The score updates live and the explanations change |
| 8 | Click the PR → **Documents** | Executive brief and CAB packet open as pages; .eml and evidence ZIP download |
| 9 | Merge the PR | Toast "PR #N merged". It leaves Open pull requests. |
| 10 | **Publish a GitHub release** (tag e.g. `v0.2.0`) | Toast "v0.2.0 assessed: X/100". It appears in Recent releases and Releases. |
| 11 | Open the release → **Documents → Audit evidence pack** | ZIP whose `manifest.json` SHA-256 values match the files (`Get-FileHash`) |
| 12 | Analytics | Risk trend, decisions per week, top drivers and per-repo risk from your data |
| 13 | Run `.\deploy\start.ps1 -Stop`, then `.\deploy\start.ps1` | Data still there. If the URL changed, the webhook was re-pointed (step 5 shows the new URL). |
| 14 | Turn off Wi-Fi for 30 seconds, then reconnect | Pill shows **Reconnecting**, then **Live**. Missed events are replayed. |

## 4. Demo runbook (C-suite, ~8 minutes)

Before the meeting:
- Run `start.ps1`, then `-Check`.
- Connect the demo repository, sign in, and keep one browser window on the Dashboard.
- Prepare a branch containing a risky change, e.g. a migration plus an auth change.

1. **The problem (1 min):** "Every release is a bet. Today the CAB decides on a spreadsheet and gut feel."
2. **Dashboard (1 min):** real repositories, risk on every open PR, what needs a decision.
3. **Live (2 min):** open the prepared PR on GitHub, in front of them. Within seconds the toast appears and the PR lands on the dashboard with a score and conditions. Open it: why it's risky, every point explained with evidence, rollout and rollback plan, control observations.
4. **Governance output (2 min):** **Documents → CAB packet** (print view), **Executive brief**, and the **Audit evidence pack**: "every document is generated from one assessment, and an auditor can verify it hasn't been altered."
5. **Memory and analytics (1 min):** similar past releases and their outcomes; Analytics trends.
6. **Close (1 min):** deterministic, explainable, reproducible (same inputs → same input hash → same score), and works on GitHub today.

If the tunnel drops mid-demo, run `.\deploy\start.ps1` (about 30 seconds). As a static fallback, the sample documents are in `docs/examples/delivery/`.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| `Docker Desktop is not running` | Start Docker Desktop; wait for "Engine running" |
| GitHub says "redirect_uri is not associated with this application" | The tunnel URL changed. Update both URLs in the OAuth App (the script prints them). |
| Pill stays **Demo** after sign-in | You signed in on localhost. Use the public URL. |
| No webhook on the repository | You need admin rights on the repo. Status: `GET /api/live/status`. The 2-minute sync still updates the dashboards. |
| Webhook deliveries fail (red) on GitHub | The URL changed while the app was down. Re-run `start.ps1`; webhooks are re-pointed within 30 seconds. |
| Score didn't change after a push | Draft PRs aren't scored. Mark the PR ready for review. |
| Start over with an empty database | `docker compose --profile quick down -v` (deletes the volume), then `start.ps1` |

## Configuration reference (`.env.local`)

| Variable | Default | Purpose |
|---|---|---|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | – | GitHub OAuth App |
| `SESSION_SECRET` | generated | Encrypts GitHub tokens at rest, signs sessions |
| `WEBHOOK_SECRET` | generated | Signs and verifies GitHub webhooks |
| `PUBLIC_URL` | discovered | Set for a named tunnel or any fixed https URL |
| `TUNNEL_TOKEN` | – | Named Cloudflare tunnel (switches to the `named` profile) |
| `SYNC_INTERVAL_SECONDS` | 120 | Background sync interval (minimum 30) |
| `GITHUB_SCOPES` | `repo read:user` | `repo` includes repository webhooks |
| `RELEASEIQ_DISABLE_SCHEDULER` | false | Turn off background sync (webhooks still work) |
