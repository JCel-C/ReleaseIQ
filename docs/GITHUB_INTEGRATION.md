# GitHub integration

Connect GitHub with OAuth, pick repositories, and import pull requests, commits and releases into the local ReleaseIQ database.

## Setup (≈2 minutes)

1. **Create a GitHub OAuth App**: github.com → Settings → Developer settings → OAuth Apps → *New OAuth App*
   - Homepage URL: `http://localhost:3000`
   - Authorization callback URL: `http://localhost:3000/api/auth/github/callback`
2. Copy `.env.example` to `.env.local` and set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SESSION_SECRET` (32+ random characters).
3. `npm run dev`, open **http://localhost:3000/connect**, click **Continue with GitHub**.

Requires **Node.js 22.13+**: the database uses Node's built-in `node:sqlite`, so there is no native module to compile.

## Flow

```
Browser                         ReleaseIQ                                   GitHub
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
| GET | `/api/github/repos` | Repos the user can access on GitHub, with `connectedId` if connected |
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
- **Read-only:** ReleaseIQ only reads from GitHub. The `repo` scope is needed for private repos. Set `GITHUB_SCOPES="public_repo read:user"` for public-only.
- **Isolation:** every query is scoped by `user_id`, so users only see repositories they connected.

## Limits & next steps

- Each import fetches up to 200 PRs, 500 commits and 100 releases (configurable). It runs inside the request. For large organizations, move it to a background job queue.
- Next: GitHub webhooks (`pull_request`, `push`, `release`) for live updates, and a GitHub App for org-wide installs with fine-grained permissions.
- Feed the imported PRs and commits into `lib/risk.ts` signals (change size, author familiarity, migrations detected from file paths).
