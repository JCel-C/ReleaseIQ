# Team members confirmed with Microsoft Entra ID

Admins add people by **work email**. Release Steward confirms each person in the workspace's Microsoft Entra directory, emails them their role from a Microsoft 365 mailbox, and lets them **sign in with Microsoft**, but only as the exact Entra account that was confirmed. Adding developers by GitHub username still works as before.

## Flow

1. **Add.** On Team → Add a person → Work email, the admin enters the email and roles.
2. **Confirm.** Release Steward gets an app-only token for the workspace's app registration and looks the person up in Microsoft Graph (`/users/{email}`, then a `mail`/`userPrincipalName` filter for aliases).
   - Not found → refused (404).
   - Account disabled → refused (409).
   - Otherwise the member is stored with their tenant ID, object ID, display name, job title, department and user type (`member_entra`).
3. **Welcome email.** Sent with Graph `sendMail` from the workspace's sender mailbox (saved to Sent Items). It contains:
   - their role(s);
   - what each role approves;
   - what Release Steward is;
   - a **Sign in with Microsoft** link.

   If sending fails, the person is still added, and the error shows on their row and in the audit log. **Send email** retries.
4. **Sign in.** `/api/auth/microsoft/start?email=…&ws=…` sends the browser to the workspace tenant's authorize endpoint (with `login_hint` and `prompt=select_account`), keeping an encrypted state/nonce cookie for 10 minutes. On the callback, Release Steward redeems the code with the client secret, then checks that:
   - `aud` = the workspace's client ID;
   - `tid` = the workspace's tenant and `iss` = `https://login.microsoftonline.com/{tid}/v2.0`;
   - `nonce` matches and `exp` hasn't passed;
   - `tid` + `oid` = the confirmed member, whose account is enabled.

   Anything else is refused and audited (`auth.signin_refused`). The id_token comes straight from Microsoft's token endpoint over TLS in exchange for the client secret, so its signature isn't checked separately (OpenID Connect Core 3.1.3.7).
5. **Access.** The person gets a Release Steward user with no GitHub account (negative `github_id`, linked in `entra_users`) and lands in that workspace with their roles.
   - **Check in Entra** looks them up again; a disabled or deleted account ends their sessions and access.
   - **Remove** ends their sessions at once.

## Set-up (per workspace, Team page → Microsoft Entra ID, admins)

1. Azure portal → **Microsoft Entra ID → App registrations → New registration**, single tenant.
2. **Redirect URI** (Web): `https://<your Release Steward address>/api/auth/microsoft/callback`. The Team page shows the exact value. Update it whenever the address changes, for example when moving to Azure.
3. **API permissions → Microsoft Graph → Application:** `User.Read.All`, `Mail.Send`, then **Grant admin consent**. Sign-in uses the default delegated `User.Read` plus `openid profile email`.
4. **Certificates & secrets → New client secret.** Enter the *value* in Release Steward. It's encrypted with `SESSION_SECRET` and never shown again. Note its expiry.
5. **Sender mailbox:** for example a shared mailbox `releaseiq@yourdomain`. To stop the app sending as anyone else, an Exchange admin can scope it:
   ```powershell
   New-ApplicationAccessPolicy -AppId <client-id> -PolicyScopeGroupId releaseiq@yourdomain -AccessRight RestrictAccess -Description "Release Steward sends only as this mailbox"
   ```
6. **Test connection** (token + sender lookup) and **Send a test email**.

If the database moves to another machine (for example to Azure), keep the same `SESSION_SECRET`. Otherwise the stored client secret (and the GitHub and connector tokens) can't be decrypted and must be entered again.

## API

| Route | |
|---|---|
| `GET /api/team/entra` | settings (no secret) and the redirect URI |
| `POST /api/team/entra` | `{ tenant, clientId, secret?, sender }`, admins |
| `DELETE /api/team/entra` | admins |
| `POST /api/team/entra/test` | `{ sendTo? }`, admins |
| `POST /api/team` | `{ email, roles, admin? }` (Entra) or `{ login, roles, admin? }` (GitHub), admins |
| `POST /api/team/:id/welcome` | resend the welcome email, admins |
| `POST /api/team/:id/verify` | look the person up in Entra again, admins |
| `GET /api/auth/microsoft/start`, `/callback` | Sign in with Microsoft |

Audit actions: `settings.entra_*`, `team.member_added` (with the Entra details), `team.welcome_sent` / `team.welcome_failed`, `team.member_verified`, `auth.signin`, `auth.signin_refused`.

Code: `lib/entra/graph.ts`, `welcome.ts` (pure), `store.ts`; `components/team/EntraSettings.tsx`, `SignInView.tsx`. Tests: `tests/entra.test.mts`.
