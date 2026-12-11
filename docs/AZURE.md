# Release Steward on Azure

Release Steward runs on one Linux VM in **South Africa North** (Johannesburg), using the same Docker image as the desktop deployment, behind your existing Cloudflare tunnel. GitHub Actions deploys it; nobody needs to log in to the server.

```
GitHub Actions ──OIDC──▶ Azure ──run-command──▶ VM (Ubuntu 24.04, Docker)
                                                 ├─ releaseiq  (ghcr.io/jcel-c/releaseiq:<version>)
 customers ──▶ Cloudflare ◀──outbound tunnel──── └─ cloudflared
                                                 data disk: database, backups, settings
                                                 Key Vault: settings   ·   Blob storage: backup copies
```

**Why a VM:** the database is SQLite. It needs a local disk and exactly one running copy of the app. App Service and Container Apps keep files on a network share and like to run several copies. Moving to them would mean switching to Azure Database for PostgreSQL first.

## What gets created (`deploy/azure/main.bicep`)

| Resource | Purpose |
|---|---|
| VM `vm-riq-prod` (Standard_B2s, Trusted Launch, Ubuntu 24.04) | Runs the app and the tunnel. SSH key only, no passwords |
| Network with **no inbound rules** + static public IP | Outbound only (GitHub, the registry, Cloudflare). Customers arrive through the tunnel |
| Data disk (32 GB Premium SSD) at `/srv/releaseiq` | Database, encrypted backups, settings. Kept if the VM is deleted |
| Key Vault (RBAC, purge protection) | The app's settings (what `.env.local` holds on the desktop). The VM reads them with its own identity |
| Storage account, `backups` container (geo-redundant to South Africa West, no public access, no keys) | Off-machine copy of every backup, every hour. Deleted after 30 days (7-day recovery window) |
| Recovery Services vault (only with `enableVmBackup=true`) | Optional daily snapshot of the whole VM. Off by default: see Backups below |
| Identity `id-riq-prod-deploy` + GitHub federated credential | Lets the **Deploy** workflow run commands on this VM, and only from the `production` environment |

Rough cost: **US$45–55 a month**. Most of it is the VM (about US$35); the disks and storage make up the rest.

## 1. Deploy the infrastructure (once, about 10 minutes)

Open **Azure Cloud Shell** (Bash) from the Azure portal and run:

```bash
git clone https://github.com/JCel-C/ReleaseIQ.git && cd Release Steward
az account set --subscription "<your subscription name or id>"
az vm list-skus -l southafricanorth --size Standard_B2s -o table   # should list it with no restrictions
ssh-keygen -t ed25519 -f ~/.ssh/releaseiq -N ""                     # emergency SSH key; keep it in your password manager
az group create -n rg-releaseiq-prod -l southafricanorth
az deployment group create -g rg-releaseiq-prod -f deploy/azure/main.bicep \
  -p sshPublicKey="$(cat ~/.ssh/releaseiq.pub)" operatorPrincipalId="$(az ad signed-in-user show --query id -o tsv)" \
  --query properties.outputs -o json
```

You need **Owner** (or User Access Administrator plus Contributor) on the subscription or resource group, because the template grants roles. Keep the outputs: `vmName`, `keyVaultName`, `storageAccountName`, `deployClientId`, `tenantId` and `subscriptionId`. None of them is a secret.

If B2s isn't offered, add `-p vmSize=Standard_B2s_v2` (or any 2 vCPU, 4–8 GB size the first command lists).

If the deployment fails with **QuotaExceeded**, the subscription allows 0 vCPUs for that size family in the region. Request more under **Quotas → Compute** (South Africa North, for example **Standard BSv2 Family vCPUs** = 4); it's usually approved within minutes. Pick a size whose disk controller includes SCSI: NVMe-only sizes (most v6 and v7) aren't supported by this template.

The VM sets itself up on first boot: Docker, the data disk and `/opt/releaseiq/riq.sh`. It does **not** start Release Steward yet.

## 2. Connect GitHub (once)

In the repository, open **Settings → Environments → New environment**, name it `production` and create it. Then:

- **Deployment protection rules:** add yourself as a **required reviewer**. Every deploy, rollback and restore then waits for your approval.
- **Deployment branches and tags:** choose "Selected branches and tags" and add `main` and `v*`.
- **Environment variables** (Variables, not Secrets: none of these is secret):

| Variable | Value |
|---|---|
| `AZURE_CLIENT_ID` | `deployClientId` output |
| `AZURE_TENANT_ID` | `tenantId` output |
| `AZURE_SUBSCRIPTION_ID` | `subscriptionId` output |
| `AZURE_RESOURCE_GROUP` | `rg-releaseiq-prod` |
| `AZURE_VM_NAME` | `vmName` output |
| `PUBLIC_URL` | `https://releasesteward.com` |

Put `AZURE_VM_NAME` in the **repository** variables too (Settings → Secrets and variables → Actions → Variables). The Docker workflow checks it there before it deploys a release.

**Container image:** the VM pulls `ghcr.io/jcel-c/releaseiq`. The repository is public, so make the package public: your GitHub profile → **Packages** → `releaseiq` → **Package settings** → **Change visibility → Public**. If you'd rather keep it private, create a fine-grained token with *read packages* only and store it as `GHCR-TOKEN` (step 3, `-Set "GHCR_TOKEN=…"`). It's used only to pull the image and never reaches the app.

**Check it works:** Actions → **Deploy** → Run workflow, action `status`. It should sign in to Azure and report "Not deployed yet".

If sign-in fails with **AADSTS700213: No matching federated identity record**, the repository sends ID-based subjects (`repo:JCel-C@<owner id>/ReleaseIQ@<repo id>:environment:production`). Copy the repository part from the error and either update the credential in Cloud Shell:

```bash
az identity federated-credential update -g rg-releaseiq-prod --identity-name id-riq-prod-deploy -n github-production --issuer https://token.actions.githubusercontent.com --subject "repo:JCel-C@<owner id>/ReleaseIQ@<repo id>:environment:production" --audiences api://AzureADTokenExchange
```

or re-run the step 1 deployment with `-p githubSubjectRepository="JCel-C@<owner id>/ReleaseIQ@<repo id>"`. Pass the same parameter on every later run of the template, or it switches back to the name-based subject.

## 3. Copy the settings to Key Vault (from your PC)

Install the Azure CLI once (`winget install Microsoft.AzureCLI`), then in `C:\dev\releaseIQ`:

```powershell
az login
.\deploy\azure\set-secrets.ps1 -VaultName <keyVaultName>
```

The script copies every setting from `.env.local` except the desktop-only ones (`BACKUP_HOST_DIR` and similar). It also sets `LEGAL_HOSTING` to "Microsoft Azure, South Africa North region (Johannesburg)" for the sub-processor list, unless you already set it. Values go straight to Key Vault and are never printed.

If you've set up the GitHub App (`docs/GITHUB_INTEGRATION.md`), `GITHUB_APP_PRIVATE_KEY` goes across as its one-line base64 form, like any other value.

**`SESSION_SECRET` and `BACKUP_KEY` must stay exactly as they are.** Stored connector tokens and your backups are encrypted with them.

Change one value later with:

```powershell
.\deploy\azure\set-secrets.ps1 -VaultName <keyVaultName> -Set "ALERT_WEBHOOK_URL=https://…"
```

Then run **Deploy** with action `deploy` and the version that's live, to apply it.

## 4. Release a version

Releases are git tags. Tagging `main` builds the image `ghcr.io/jcel-c/releaseiq:1.0.0` and deploys it after your approval:

```bash
git tag v1.0.0 && git push origin v1.0.0
```

Do the first one (`v1.0.0`) before moving day, so there's an image to run. You can also deploy `latest` (the newest `main`) or `sha-abc1234` (any commit on `main`) with Actions → **Deploy** → action `deploy`.

## 5. Moving day: the PC to Azure (about 20 minutes of downtime)

Never have the tunnel running in two places. Cloudflare would split traffic between two separate databases.

1. **Tell customers** about the maintenance window (for example, 30 minutes on a Sunday morning).
2. **On the PC**, take a final backup and stop:
   ```powershell
   .\deploy\start.ps1 -Backup
   .\deploy\start.ps1 -Stop
   ```
   Check that nothing on the PC is still running the tunnel (`docker ps` is empty).
3. **Upload that backup** (it's encrypted). Use the newest file in your backup folder:
   ```powershell
   az storage blob upload --auth-mode login --account-name <storageAccountName> -c backups -f "<backup folder>\releaseiq-<time>.riqbak"
   ```
   Upload the matching `.json` file the same way.
4. **Restore on Azure:** Actions → **Deploy** → action `restore`, backup `releaseiq-<time>.riqbak`, confirm `RESTORE`, version `v1.0.0`. After your approval it fetches the backup, verifies it, restores it, and starts the app and then the tunnel.
5. **Check:** Actions → **Deploy** → action `check`. Then sign in at https://releasesteward.com and open **Audit** ("Integrity verified"), **Platform console** (monitoring, backups) and a repository (sync runs).
6. **Keep the PC's copy** for two weeks, then delete `releaseiq_releaseiq-data` and the old backups from the PC. Don't start the PC deployment again.

The URL, GitHub OAuth callback, webhooks and Stripe webhook all stay the same, because the hostname doesn't change.

## Changing the web address

The app builds every link from `PUBLIC_URL`, so a new address is settings, not code. This is how the move from `releaseiq.nodesandnotions.com` to `releasesteward.com` was done:

1. **Domain on Cloudflare:** add the domain to the Cloudflare account that has the tunnel (Free plan) and switch its nameservers at the registrar to Cloudflare's. Wait until Cloudflare says it's active.
2. **Tunnel:** Zero Trust → Networks → Tunnels → the tunnel → **Public hostnames**: add the new hostname (and `www.`) with the same service as the existing one. Keep the old hostname until step 6.
3. **GitHub App:** Homepage URL, Webhook URL (`https://<new>/api/webhooks/github`) and Setup URL (`https://<new>/api/github/app/setup`) to the new address; add `https://<new>/api/auth/github/callback` as an extra Callback URL, so sign-in works on both addresses during the switch.
4. **`PUBLIC_URL`:** `.\deploy\azure\set-secrets.ps1 -VaultName <keyVaultName> -Set "PUBLIC_URL=https://<new>"`, and the same value in the GitHub `production` environment variable `PUBLIC_URL` (the outside health check uses it).
5. **Apply:** Actions → **Deploy** → action `deploy` with the live version. Repository webhooks follow `PUBLIC_URL` on their own. If Stripe is set up, change the webhook endpoint's URL in Stripe (editing keeps its signing secret). Workspaces that use Microsoft sign-in add `https://<new>/api/auth/microsoft/callback` as a redirect URI in their app registration.
6. **Old address:** a Cloudflare Redirect Rule on the old zone (301 to `https://<new>/$1`), then remove the old public hostname from the tunnel and the old callback URL from the GitHub App.

People sign in once more on the new address: browsers keep login cookies per domain. No data moves.

## Running it

Everything goes through Actions → **Deploy** → Run workflow:

| Action | What it does |
|---|---|
| `deploy` + version | Backs up, runs that version, and waits for it to be healthy. If it isn't healthy within 3 minutes, it **rolls back by itself** |
| `rollback` | Goes back to the version that ran before the last deploy |
| `status` / `check` / `logs` | What's running and its health; end-to-end checks (public URL, tunnel, backups, off-machine copies); the last 300 log lines |
| `backup` / `backups` | Back up now (verified and copied to Blob storage); list backups on the server and in Blob storage |
| `restore` + backup + `RESTORE` | Replaces the database with a backup, fetched from Blob storage if needed. The current database is kept next to it |

**Backups:** the app makes an encrypted backup every `BACKUP_INTERVAL_HOURS` (default 24) and keeps `BACKUP_KEEP`. Every hour, the VM copies new backups to Blob storage, where they're kept 30 days and replicated to South Africa West. That matches the legal pages, which promise deleted customers' data leaves every backup within 40 days. If you lengthen any retention, or turn on `enableVmBackup` (whole-VM snapshots, 30 days plus 14 days soft delete), update the Terms, Privacy Policy and DPA first. To test a restore every month, restore a recent backup on a spare VM, or locally with `scripts/backup.mjs` and the same `BACKUP_KEY`/`SESSION_SECRET`.

**Updates:** Ubuntu installs security updates by itself and reboots at 02:30 UTC when one needs it. Docker restarts the app after a reboot. The cloudflared version is pinned in `deploy/azure/compose.yml`; update it by hand now and then.

**Monitoring:** `ALERT_WEBHOOK_URL` and `HEARTBEAT_URL` work as before (`docs/MONITORING.md`). Optionally add an Azure Monitor alert on the VM's availability.

**Emergency access:** with no inbound ports open, use **Run command** or **Serial console** on the VM in the Azure portal. Run command executes as root, for example `/opt/releaseiq/riq.sh status`. For SSH, redeploy the template with `-p sshSourceAddress=<your IP>` and connect as `riqadmin` with the key from step 1. Remove the rule afterwards.

## Staging (later)

Deploy the same template to `rg-releaseiq-staging` with `-p name=riq-stg githubEnvironment=staging`, plus its own Cloudflare tunnel hostname and its own Key Vault values (a different `SESSION_SECRET`, a separate GitHub App). Then add a `staging` environment in GitHub. The workflow currently targets `production`; adding staging is one input.
