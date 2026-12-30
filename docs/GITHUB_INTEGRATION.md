# GitHub integration

Connect GitHub with OAuth, pick repositories, and import pull requests, commits and releases into the local Release Steward database.

## Setup (≈2 minutes)

1. **Create a GitHub OAuth App**: github.com → Settings → Developer settings → OAuth Apps → *New OAuth App*
   - Homepage URL: `http://localhost:3000`
   - Authorization callback URL: `http://localhost:3000/api/auth/github/callback`
2. Copy `.env.example` to `.env.local` and set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SESSION_SECRET` (32+ random characters).
3. `npm run dev`, open **http://localhost:3000/connect**, click **Continue with GitHub**.

Requires **Node.js 22.13+**: the database uses Node's built-in `node:sqlite`, so there is no native module to compile.

## GitHub App (recommended for production)

With an OAuth App, Release Steward reads repositories with the token of the person who connected them, using the `repo` scope. That scope covers **every** private repository the person can reach, in every organisation, with write access. Security reviewers at banks and insurers rightly push back. With the **GitHub App**:

- the customer's GitHub organisation installs it on the repositories it chooses, and can change or remove that on GitHub at any time;
- permissions are limited to what Release Steward uses and are read-only, except that it can approve or reject deployments that wait for it (only where you add it as a deployment protection rule, see [DEPLOYMENTS.md](DEPLOYMENTS.md));
- Release Steward reads with **installation tokens** that belong to the organisation and expire after an hour, so syncing keeps working when the person who connected it leaves;
- GitHub sends webhooks for the whole installation, so nobody needs repository admin rights.

Logins don't change: people still use **Continue with GitHub** (the app's own login, which has no scopes).

### Create the app (once, about 10 minutes)

github.com → your organisation (or your account) → **Settings → Developer settings → GitHub Apps → New GitHub App**:

| Field | Value |
|---|---|
| GitHub App name | `Release Steward` (its URL name, the **slug**, is shown afterwards: `github.com/apps/<slug>`) |
| Homepage URL | your public URL, e.g. `https://releasesteward.com` |
| Callback URL | `<public URL>/api/auth/github/callback` |
| Expire user authorization tokens | on |
| Request user authorization (OAuth) during installation | **off** (Release Steward's own login handles it) |
| Setup URL | `<public URL>/api/github/app/setup`, with **Redirect on update** ticked |
| Webhook | active. URL `<public URL>/api/webhooks/github`, secret = your `WEBHOOK_SECRET` |
| Repository permissions | **Contents: Read-only**, **Pull requests: Read-only**, **Actions: Read-only**, **Deployments: Read and write** (only used to answer deployment protection rules; Metadata: Read-only is added automatically) |
| Organization and account permissions | none |
| Subscribe to events | **Push**, **Pull request**, **Release**, **Deployment protection rule** |
| Where can this GitHub App be installed? | **Any account** (customers install it on their own organisations) |

Then on the app's page:

1. Note the **App ID** and the **Client ID**. Click **Generate a new client secret**.
2. Under **Private keys**, click **Generate a private key**. A `.pem` file downloads.
3. Turn the key into one line of base64 (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Downloads\releaseiq.….private-key.pem"))`
4. In `.env.local` (and Key Vault, with `set-secrets.ps1`):
   - `GITHUB_APP_ID`, `GITHUB_APP_SLUG` and `GITHUB_APP_PRIVATE_KEY` (the base64 line);
   - **replace** `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` with the app's Client ID and new client secret.
5. Restart Release Steward, then delete the `.pem` file from Downloads (Key Vault and `.env.local` hold it now).

Afterwards the old OAuth App can be deleted on GitHub, once every workspace has moved (below).

### What customers do

**Connect repository** → **Add the GitHub App** → GitHub asks which account and which repositories → back in Release Steward, the repositories appear in the list. In an organisation where only owners may install apps, GitHub sends the owner a request instead; Release Steward adds the installation when the owner approves it and a workspace admin opens the Connect page again (or, from GitHub, when "Redirect on update" brings them back).

Release Steward accepts an installation only when GitHub confirms that the signed-in person can manage it (`GET /user/installations` with their own token), so an installation id can't be borrowed from another customer.

### Moving existing workspaces

Nothing breaks when the app is switched on. A repository is read with the installation on its owner when there is one, and otherwise with the connecting person's token, as before. The Connect page lists repositories still read the old way. Adding the app on their owner moves them: their repository webhooks are removed and the app's webhooks take over. Removing the app on GitHub (or "Stop using" in Release Steward) stops syncing for those repositories, and the sync error says to add the app.

Installation events (uninstalled, suspended, repositories changed) are recorded in the audit log. Deleting an organisation uninstalls the app where no other workspace uses that installation.

## Flow

```
Browser                         Release Steward                                   GitHub
  │ Continue with GitHub          │                                           │
  ├──GET /api/auth/github/login──▶│ state = random; Set-Cookie riq_oauth_state│
  │◀── 302 github.com/login/oauth/authorize?client_id&scope&state ───────────▶│
  │                               │                         user approves     │
  ├──GET /api/auth/github/callback?code&state ─▶ verify state == cookie       │
  │                               ├──POST /login/oauth/access_token ─────────▶│
  │                               ├──GET /user ──────────────────────────────▶│
  │                               │ upsert user · encrypt token (AES-256-GCM) │
  │◀── 302 /connect · Set-Cookie riq_session (httpOnly, SameSite=Lax) ────────│
  │ select repos → POST /api/repositories (verifies access via GET /repos/…)  │
  │ Import → POST /api/repositories/:id/import → paginated pulls/commits/releases
```

## Keeping access working

- **Login tokens are renewed.** With "Expire user authorization tokens" on, a login token lasts 8 hours and comes with a refresh token that lasts 6 months. Release Steward stores both encrypted and renews the login 15 minutes before it expires (`lib/github/userToken.ts`). GitHub accepts each refresh token once, so only one renewal runs at a time and a newer login always wins.
- **Logins from before renewal was added** have no refresh token. Those owners have to log in with GitHub once more, or add the GitHub App.
- **When access ends** (login refused, app removed), three failed syncs in a row count as stopped (`lib/live/syncHealth.ts`). The app shows a banner with the ways to reconnect, the Platform console marks the repository, the owner gets one email (`MAIL_*` settings) and the team gets one alert. The audit log records the first failure and the recovery, not every attempt.
- **Adding the app is still the better fix:** its tokens belong to the organisation, so syncing doesn't depend on one person's login.

## Database schema (`db/schema.sql`)

```
users ─┬─< sessions
       ├── github_accounts (encrypted token)
       └─< repositories ─┬─< pull_requests   UNIQUE(repository_id, number)
                         ├─< commits         UNIQUE(repository_id, sha)
                         ├─< releases        UNIQUE(repository_id, github_id)
                         └─< sync_runs       (audit of every import)
```

- Re-imports **upsert**: no duplicates, and changed PRs and releases are refreshed.
- Disconnecting a repository **cascades**: its PRs, commits, releases and sync runs are deleted.
- The data lives in `data/releaseiq.db` (git-ignored). Open it with any SQLite tool.

## API

All endpoints except `login`, `callback` and `me` need a signed-in session. Errors return `{ "error": string }`.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/auth/github/login` | Start OAuth (redirect to GitHub) |
| GET | `/api/auth/github/callback` | OAuth callback: creates the session |
| GET | `/api/auth/me` | `{ configured, user, github: { scopes, connectedAt } }` |
| POST | `/api/auth/logout` | End the session |
| GET | `/api/github/repos` | Repos Release Steward can read (the workspace's GitHub App installations, or the person's own without the app), with `connectedId` if connected |
| GET | `/api/github/installations` | GitHub App state: installations, and connected repos no installation covers (`needsApp`) |
| DELETE | `/api/github/installations/:id` | Stop using an installation in this workspace (admins) |
| GET | `/api/github/app/install` | Start adding the app (redirect to GitHub, admins) |
| GET | `/api/github/app/setup` | The app's Setup URL: GitHub returns here after installing or changing it |
| GET | `/api/repositories` | Connected repos with `pull_count`, `commit_count`, `release_count`, last sync |
| POST | `/api/repositories` | Body `{ "fullNames": ["owner/repo"] }`: connect (max 50 per call) |
| GET | `/api/repositories/:id` | Repo summary + last 10 `syncRuns` |
| DELETE | `/api/repositories/:id` | Disconnect and delete the imported data |
| POST | `/api/repositories/:id/import` | Body `{ pulls?, commits?, releases? }` (defaults: all). Returns counts + duration. `409` if an import is already running |
| GET | `/api/repositories/:id/pulls?limit&offset` | Imported PRs (newest first) |
| GET | `/api/repositories/:id/commits?limit&offset` | Imported commits on the default branch |
| GET | `/api/repositories/:id/releases?limit&offset` | Imported releases |

Example:

```bash
curl -X POST http://localhost:3000/api/repositories/1/import \
  -H "Content-Type: application/json" -b "riq_session=…" \
  -d '{"pulls":true,"commits":true,"releases":false}'
# → { "result": { "status": "succeeded", "pulls": 182, "commits": 500, "releases": 0, "durationMs": 4210 }, "repository": { … } }
```

## Security

- **CSRF:** the OAuth `state` is random, kept in an httpOnly cookie for 10 minutes and checked on callback.
- **Tokens:** GitHub access tokens are encrypted with AES-256-GCM (key derived from `SESSION_SECRET`) and never sent to the browser.
- **Sessions:** random 256-bit IDs in an httpOnly, `SameSite=Lax` cookie (`Secure` when `APP_URL` is https). They expire after 30 days.
- **Read-only, with one exception:** Release Steward only reads from GitHub, apart from approving or rejecting a deployment that waits for it as a deployment protection rule (GitHub App only, and only for environments where the customer added the rule and turned protection on; see [DEPLOYMENTS.md](DEPLOYMENTS.md)). With the GitHub App, the other permissions are read-only and limited to the repositories each customer chooses. Without it (OAuth App), the `repo` scope is needed for private repos; set `GITHUB_SCOPES="public_repo read:user"` for public-only.
- **App key:** `GITHUB_APP_PRIVATE_KEY` signs a 9-minute JWT to ask GitHub for installation tokens (cached in memory, never stored). Keep it in Key Vault or `.env.local` only; rotate it on the app's page if it leaks.
- **Isolation:** every query is scoped by `user_id`, so users only see repositories they connected.

## Limits & next steps

- Each import fetches up to 200 PRs, 500 commits and 100 releases (configurable). It runs inside the request. For large organizations, move it to a background job queue.
- Feed the imported PRs and commits into `lib/risk.ts` signals (change size, author familiarity, migrations detected from file paths).
