# Demo requests

**Request a demo** on the public site (header, hero, map, Enterprise plan, closing banners) opens a short form. Each request is:

1. **saved** in `demo_requests` (`lib/demoRequests.ts`, public `POST /api/demo-requests`, at most three per email address a day, per-IP rate limit, a hidden field catches bots) and listed in the **Demo requests** card on the platform console (`/platform`), where platform admins mark it contacted or closed;
2. **emailed to the team** at `CONTACT_EMAIL` (default hello@releasesteward.com) with everything the person entered, and Reply-To set to the person, so you answer with **Reply**;
3. **confirmed to the person** with a short thank-you from the sender mailbox ("we'll be in touch within one business day", a link to the live demo). It repeats only their first name, so the form can't be used to send someone else arbitrary text.

Emails are sent after the form has answered, so the person never waits for them. If sending fails, the request is still saved and the error shows under **Open errors** in the platform console's Monitoring card. The card itself says whether email is set up.

Code: `lib/demoMail.ts` (pure email renderers + `sendDemoRequestEmails`), `lib/platformMail.ts` (Microsoft Graph app-only token, cached, and `sendMail`), `lib/entra/graph.ts`. Tests: `tests/demoMail.test.mts` (Microsoft is faked).

## Settings

| Setting | |
|---|---|
| `MAIL_TENANT_ID` | Your Microsoft 365 tenant ID (Directory ID) |
| `MAIL_CLIENT_ID` | The app registration's Application (client) ID |
| `MAIL_CLIENT_SECRET` | A client secret of that app registration |
| `MAIL_SENDER` | Mailbox to send from. Default: `CONTACT_EMAIL` (hello@releasesteward.com) |
| `CONTACT_EMAIL` | Where notifications go. Default: hello@releasesteward.com |

Email is off until the first three are set. On Azure, add each with `deploy\azure\set-secrets.ps1 -VaultName <vault> -Set "NAME=value"` (one setting per command), then redeploy (Actions → Deploy).

## Set up Microsoft 365 (15 minutes)

The app can send **only as the sender mailbox**, nothing else: no reading mail, no other mailboxes.

### 1. Register an app

Microsoft Entra admin center (entra.microsoft.com) → **Applications → App registrations → New registration**.

- Name: `Release Steward mail`
- Supported account types: **Accounts in this organizational directory only**
- Redirect URI: leave empty → **Register**

Copy the **Application (client) ID** and the **Directory (tenant) ID** from the overview page.

### 2. Create a client secret

In the app: **Certificates & secrets → New client secret**, description `Release Steward`, expiry 24 months → **Add**. Copy the **Value** straight away (it is shown once). Put a reminder in your calendar to renew it before it expires.

Do **not** add Microsoft Graph `Mail.Send` under **API permissions**: that would let the app send as every mailbox. The next step grants it for one mailbox only.

### 3. Allow it to send as hello@ only (Exchange Online PowerShell)

On your laptop, in PowerShell:

```powershell
Install-Module ExchangeOnlineManagement -Scope CurrentUser   # once
Connect-ExchangeOnline
```

Find the app's **Object ID** under Entra admin center → **Applications → Enterprise applications → Release Steward mail** (the enterprise application's Object ID, not the app registration's). Then:

```powershell
New-ServicePrincipal -AppId <client-id> -ObjectId <enterprise-app-object-id> -DisplayName "Release Steward mail"
New-ManagementScope -Name "Release Steward sender" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'hello@releasesteward.com'"
New-ManagementRoleAssignment -App <client-id> -Role "Application Mail.Send" -CustomResourceScope "Release Steward sender"
```

Check it (can take up to an hour to apply):

```powershell
Test-ServicePrincipalAuthorization -Identity <client-id> -Resource hello@releasesteward.com   # InScope: True
Test-ServicePrincipalAuthorization -Identity <client-id> -Resource support@releasesteward.com # InScope: False
```

### 4. Add the settings and redeploy

```powershell
.\deploy\azure\set-secrets.ps1 -VaultName <vault> -Set "MAIL_TENANT_ID=<tenant-id>"
.\deploy\azure\set-secrets.ps1 -VaultName <vault> -Set "MAIL_CLIENT_ID=<client-id>"
.\deploy\azure\set-secrets.ps1 -VaultName <vault> -Set "MAIL_CLIENT_SECRET=<secret value>"
```

Then Actions → Deploy → **deploy** with the current version. The Demo requests card on `/platform` should now say where requests are emailed. Send yourself a test request from the home page.

### Troubleshooting

- **"Microsoft Graph refused to send email as hello@… (ErrorAccessDenied)"**: the role assignment in step 3 is missing, still applying (wait an hour), or scoped to another address.
- **"The client secret is wrong or has expired"**: create a new secret (step 2) and update `MAIL_CLIENT_SECRET`.
- **Emails land in junk**: make sure SPF is set for releasesteward.com and turn on DKIM in Microsoft Defender (Email authentication settings → DKIM), adding the two `selector1`/`selector2` CNAME records in Cloudflare as **DNS only**.
