# Logging in and multi-factor authentication

Every login to Release Steward is confirmed with multi-factor authentication (MFA), for everyone, always. Sessions end when the browser closes, after 30 minutes without activity, and at most 12 hours after logging in.

## The login

1. **Home page** (`/`): anyone not logged in sees **Please log in** next to **Request a demo** (and a link to start a free trial). Someone already logged in on this browser sees **Continue to your dashboard**. **Log in** is also in the top bar.
2. **Login screen** (`/signin`, also `/login`):
   - **Continue with Microsoft**: for people added by work email (see `docs/ENTRA.md`).
   - **Continue with GitHub**: for workspace owners, and developers added by GitHub username. GitHub always shows its account picker (`prompt=select_account`), because otherwise it silently reuses whichever account is logged in on github.com. To use another account, pick **Use a different account** there. Logging out of Release Steward doesn't log you out of GitHub.
3. **MFA** (`/signin/mfa`):
   - **Microsoft did MFA:** the id_token's `amr` claim contains `mfa`, for example because of a Conditional Access policy or security defaults. Nothing extra; the person goes straight in.
   - **Otherwise:** this covers every GitHub login (GitHub doesn't tell us whether 2FA was used) and Microsoft logins without MFA. The person enters a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, Authy, 1Password).
     - **First time:** scan a QR code (or type the key), enter the first code, then save **10 one-time recovery codes**. They are shown once and can be downloaded or copied.
     - **Lost phone:** use a recovery code; each works once.
     - **Five wrong codes** end the login attempt (`auth.mfa_locked`).
     - **Ten wrong codes in 15 minutes**, across login attempts, browsers and networks, pause the account for 15 minutes, even for the right code or a recovery code (`auth.account_locked`, table `auth_failures`). An admin's MFA reset lifts the pause.
   - **Rate limits per IP** (`lib/server/rateLimit.ts`): 20 login starts and 30 MFA requests per 10 minutes. Over the limit, people see "Too many attempts. Please wait N minutes" (429 with `Retry-After`, or back on `/signin` with the message).

Until MFA is done, the session is *pending*. It can't open any page or API except the MFA step. The app pages send it to `/signin/mfa`.

## Sessions (`lib/auth/sessions.ts`)

| Rule | How |
|---|---|
| Browser closed | The session cookie has no expiry date, so the browser drops it when it closes |
| 30 minutes idle | `session_state.last_seen_at` is updated by page loads and actions (at most once a minute); background polling (live updates, sidebar badges, notifications, the session check) doesn't count. Open pages check `/api/auth/session` every minute and go to the login screen when the session has ended |
| 12 hours | Measured from login, whatever the activity |
| Before this change | Older sessions have no login state and end at once: everyone logs in again and sets up MFA |

An ended session goes to `/api/auth/expired`, which forgets the cookie and opens the login screen with a short explanation. The live-update stream closes itself when its session ends.

## Authenticator codes (`lib/auth/totp.ts`)

- **Standard:** RFC 6238 TOTP (HMAC-SHA1, 30-second steps, 6 digits), checked against the RFC's published examples in `tests/auth.test.mts`.
- **Clock drift:** codes are accepted for one step either side.
- **No reuse:** a code can't be used twice (`user_mfa.last_step`).
- **Storage:**
  - the secret is encrypted with `SESSION_SECRET`;
  - recovery codes are stored only as SHA-256 hashes.

## Resets (lost phone and recovery codes)

- **Team members:** a workspace admin uses **Reset MFA** on the Team page. Admins can't reset their own.
- **Organisation owners:** a platform admin uses **Reset owner MFA** in the Platform console, after confirming who they are.

A reset removes the authenticator app and recovery codes and logs the person out. They set up a new app at their next login. It works even when the organisation is read-only.

## Audit

| Action | Event |
|---|---|
| GitHub verified (MFA next) | `auth.github_verified` |
| App set up | `auth.mfa_enrolled` |
| Logged in, including how (authenticator code, recovery code with how many are left, or Microsoft MFA) | `auth.signin` |
| Wrong code | `auth.mfa_failed` |
| Too many wrong codes | `auth.mfa_locked` |
| Account paused (10 wrong codes in 15 minutes) | `auth.account_locked` |
| Reset | `auth.mfa_reset` |
| Log out | `auth.signout` |

## API

| Route | |
|---|---|
| `POST /api/auth/mfa/setup` | new authenticator secret and QR code for the pending login |
| `POST /api/auth/mfa/confirm` | `{ code }`: finish set-up; returns the recovery codes once |
| `POST /api/auth/mfa/verify` | `{ code }` or `{ recoveryCode }`: finish logging in |
| `GET /api/auth/session` | `{ status: none \| pending \| active \| expired, reason }` |
| `GET /api/auth/expired` | forget an ended session and go to the login screen |
| `POST /api/team/:id/reset-mfa` | admins |
| `POST /api/platform/orgs/:id/reset-mfa` | platform admins |
