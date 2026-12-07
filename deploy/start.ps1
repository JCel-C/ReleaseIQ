<#
.SYNOPSIS
  Run ReleaseIQ on this PC with Docker Desktop and a public HTTPS URL (Cloudflare tunnel).

.EXAMPLE
  .\deploy\start.ps1            # first run: creates .env.local, builds, starts, prints the URL and GitHub settings
  .\deploy\start.ps1 -Check     # end-to-end checks: app, tunnel, webhook signature, live stream
  .\deploy\start.ps1 -Status    # containers + health
  .\deploy\start.ps1 -Logs      # follow the app log
  .\deploy\start.ps1 -Stop      # stop everything (data is kept)
  .\deploy\start.ps1 -Pull      # use the image CI published to GHCR instead of building (needs: docker login ghcr.io)
  .\deploy\start.ps1 -Backup    # encrypted database backup now, then verify it (daily backups run by themselves)
  .\deploy\start.ps1 -Backups   # list backups
  .\deploy\start.ps1 -Restore latest   # (or a file name) stop the app, restore, start again
#>
[CmdletBinding()]
param([switch]$Stop, [switch]$Status, [switch]$Check, [switch]$Logs, [switch]$Pull, [switch]$Backup, [switch]$Backups, [string]$Restore)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$EnvFile = Join-Path $Root ".env.local"

function Write-Step($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "  [PASS] $m" -ForegroundColor Green }
function Write-Bad($m)  { Write-Host "  [FAIL] $m" -ForegroundColor Red }
function Write-Note($m) { Write-Host "  $m" -ForegroundColor Gray }

function New-Secret {
  $b = New-Object byte[] 48
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  ([Convert]::ToBase64String($b)) -replace '[+/=]', ''
}
function Get-EnvValue([string]$Name) {
  if (-not (Test-Path $EnvFile)) { return "" }
  $line = Get-Content $EnvFile | Where-Object { $_ -match "^\s*$Name\s*=" } | Select-Object -Last 1
  if ($line) { return ($line -split "=", 2)[1].Trim() } else { return "" }
}
function Set-EnvValue([string]$Name, [string]$Value) {
  $out = New-Object System.Collections.Generic.List[string]
  $found = $false
  if (Test-Path $EnvFile) {
    foreach ($l in (Get-Content $EnvFile)) {
      if ($l -match "^\s*$Name\s*=") { $out.Add("$Name=$Value"); $found = $true } else { $out.Add($l) }
    }
  }
  if (-not $found) { $out.Add("$Name=$Value") }
  Set-Content -Path $EnvFile -Value $out -Encoding ascii
}
function Get-Profile { if (Get-EnvValue "TUNNEL_TOKEN") { "named" } else { "quick" } }
# Plain function on purpose: an advanced function would bind "-d" to its own -Debug switch.
function Invoke-Compose {
  $rest = @($args)
  & docker compose --profile (Get-Profile) @rest
  if ($LASTEXITCODE -ne 0) { throw "docker compose $($rest -join ' ') failed" }
}
function Test-PortFree([int]$Port) {
  try { $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port); $l.Start(); $l.Stop(); return $true } catch { return $false }
}
function Test-OurPort([string]$Service, [int]$Inner, [int]$Port) {
  # Is one of our own running containers already publishing this port? (Windows PowerShell 5.1 turns
  # native stderr into errors under -Stop, so relax it for this probe.)
  $ErrorActionPreference = "Continue"
  try { $p = (& docker compose --profile (Get-Profile) port $Service $Inner 2>$null) | Select-Object -First 1 } catch { $p = $null }
  return [bool]($p -and $p -match ":$Port$")
}
# Keep the saved port if it's free or already ours; otherwise take the next free one and remember it.
function Resolve-Port([string]$Name, [int]$Default, [string]$Service, [int]$Inner) {
  $saved = Get-EnvValue $Name
  $port = if ($saved) { [int]$saved } else { $Default }
  if (-not (Test-PortFree $port) -and -not (Test-OurPort $Service $Inner $port)) {
    $old = $port
    $port = ($Default..($Default + 50) | Where-Object { Test-PortFree $_ } | Select-Object -First 1)
    if (-not $port) { throw "No free port near $Default" }
    Write-Host "  Port $old is in use by another program; using $port instead." -ForegroundColor Yellow
  }
  if ((Test-Path $EnvFile) -and $saved -ne "$port") { Set-EnvValue $Name "$port" }
  Set-Item -Path "env:$Name" -Value "$port"
  return $port
}
function Get-Health { try { Invoke-RestMethod "$Local/api/health" -TimeoutSec 5 } catch { $null } }
function Wait-Health([int]$Seconds = 180) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) { $h = Get-Health; if ($h -and $h.ok) { return $h }; Start-Sleep 2 }
  throw "ReleaseIQ did not become healthy. Run: .\deploy\start.ps1 -Logs"
}
function Get-TunnelUrl([int]$Seconds = 90) {
  if ((Get-Profile) -eq "named") { return (Get-EnvValue "PUBLIC_URL") }
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try { $q = Invoke-RestMethod "http://127.0.0.1:$env:TUNNEL_METRICS_PORT/quicktunnel" -TimeoutSec 3; if ($q.hostname) { return "https://$($q.hostname)" } } catch {}
    Start-Sleep 2
  }
  throw "The Cloudflare tunnel did not report a URL. Run: docker compose --profile quick logs tunnel"
}
function Wait-AppSeesUrl([string]$Url, [int]$Seconds = 45) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) { $h = Get-Health; if ($h -and $h.publicUrl -eq $Url) { return $true }; Start-Sleep 3 }
  return $false
}

# --------------------------------------------------------------------------- docker available?
try { $null = & docker version --format "{{.Server.Version}}" 2>$null; if ($LASTEXITCODE -ne 0) { throw } }
catch { Write-Host "Docker Desktop is not running. Start it, wait for 'Engine running', then re-run this script." -ForegroundColor Yellow; exit 1 }

# Local ports (saved in .env.local once chosen)
$AppPort = if (Get-EnvValue "RELEASEIQ_PORT") { [int](Get-EnvValue "RELEASEIQ_PORT") } else { 3000 }
$env:RELEASEIQ_PORT = "$AppPort"
$env:TUNNEL_METRICS_PORT = if (Get-EnvValue "TUNNEL_METRICS_PORT") { Get-EnvValue "TUNNEL_METRICS_PORT" } else { "2000" }
$Local = "http://localhost:$AppPort"
# Backups go to a folder on this PC (outside Docker). Set BACKUP_HOST_DIR in .env.local to a synced or
# external folder (OneDrive, NAS, USB disk) so there is always a copy off this machine.
$env:BACKUP_HOST_DIR = if (Get-EnvValue "BACKUP_HOST_DIR") { Get-EnvValue "BACKUP_HOST_DIR" } else { Join-Path $Root "backups" }
New-Item -ItemType Directory -Force -Path $env:BACKUP_HOST_DIR | Out-Null

function Invoke-BackupTool([string[]]$ToolArgs) {
  # Windows PowerShell turns anything docker writes to stderr (even a warning) into an error; with
  # "Stop" that would end the script before the backup tool runs. Judge success by the exit code.
  $ErrorActionPreference = "Continue"
  $running = (& docker compose --profile (Get-Profile) ps --status running --services 2>$null) -contains "releaseiq"
  if ($running) { & docker compose --profile (Get-Profile) exec -T releaseiq node --no-warnings scripts/backup.mjs @ToolArgs | Out-Host }
  else { & docker compose --profile (Get-Profile) run --rm --no-deps -T releaseiq node --no-warnings scripts/backup.mjs @ToolArgs | Out-Host }
  return ($LASTEXITCODE -eq 0)
}

if ($Stop) { Write-Step "Stopping ReleaseIQ (data is kept)"; & docker compose --profile quick --profile named down; exit 0 }
if ($Logs) { & docker compose logs -f releaseiq; exit 0 }
if ($Backup) {
  Write-Step "Backing up the database to $env:BACKUP_HOST_DIR"
  if (-not (Invoke-BackupTool @("create"))) { exit 1 }
  if (-not (Invoke-BackupTool @("verify", "latest"))) { exit 1 }
  exit 0
}
if ($Backups) { Write-Step "Backups in $env:BACKUP_HOST_DIR"; if (-not (Invoke-BackupTool @("list"))) { exit 1 }; exit 0 }
if ($Restore) {
  Write-Step "Restore the database from backup '$Restore'"
  if (-not (Invoke-BackupTool @("verify", $Restore))) { Write-Bad "That backup can't be used; nothing was changed."; exit 1 }
  Write-Host "  This replaces ALL current data with the backup. The current database is kept next to it." -ForegroundColor Yellow
  if ((Read-Host "  Type RESTORE to continue") -cne "RESTORE") { Write-Note "Cancelled; nothing was changed."; exit 0 }
  $ErrorActionPreference = "Continue"   # docker warnings on stderr must not stop a restore half-way
  & docker compose --profile (Get-Profile) stop releaseiq | Out-Null
  & docker compose --profile (Get-Profile) run --rm --no-deps -T releaseiq node --no-warnings scripts/backup.mjs restore $Restore
  $ok = ($LASTEXITCODE -eq 0)
  & docker compose --profile (Get-Profile) up -d | Out-Null
  if ($ok) { Write-Ok "Restored and started again. Open the Audit screen to check the audit chain." } else { Write-Bad "Restore failed; the app was started again with the data it had." ; exit 1 }
  exit 0
}
if ($Status) {
  & docker compose --profile (Get-Profile) ps
  $h = Get-Health
  if ($h) { $h | ConvertTo-Json -Depth 4 } else { Write-Bad "App is not answering on $Local" }
  exit 0
}

# --------------------------------------------------------------------------- end-to-end checks
if ($Check) {
  Write-Step "End-to-end checks"
  $fail = 0
  $h = Get-Health
  if ($h -and $h.ok) { Write-Ok "App healthy on $Local (database $($h.db))" } else { Write-Bad "App not healthy on $Local"; exit 1 }
  $url = $h.publicUrl
  if ($url -like "https://*") { Write-Ok "Public URL: $url ($($h.publicUrlSource))" } else { Write-Bad "No public https URL yet ($url)"; $fail++ }
  try { $ph = Invoke-RestMethod "$url/api/health" -TimeoutSec 15; if ($ph.ok) { Write-Ok "Reachable through the tunnel" } else { throw } } catch { Write-Bad "Not reachable through the tunnel: $url"; $fail++ }
  if ($h.githubOAuthConfigured) { Write-Ok "GitHub OAuth configured (callback $($h.oauthCallback))" } else { Write-Bad "GitHub OAuth not configured (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET in .env.local)"; $fail++ }
  if ($h.webhookSecretConfigured) { Write-Ok "Webhook secret configured" } else { Write-Bad "WEBHOOK_SECRET missing in .env.local"; $fail++ }
  $secret = Get-EnvValue "WEBHOOK_SECRET"
  if ($secret -and $url -like "https://*") {
    $body = '{"zen":"ReleaseIQ end-to-end check","hook_id":0}'
    $hmac = New-Object System.Security.Cryptography.HMACSHA256
    $hmac.Key = [Text.Encoding]::UTF8.GetBytes($secret)
    $sig = "sha256=" + (-join ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($body)) | ForEach-Object { $_.ToString("x2") }))
    try {
      $r = Invoke-RestMethod "$url/api/webhooks/github" -Method Post -Body $body -ContentType "application/json" -Headers @{ "X-GitHub-Event" = "ping"; "X-Hub-Signature-256" = $sig } -TimeoutSec 15
      if ($r.pong) { Write-Ok "Signed webhook accepted through the tunnel" } else { throw }
    } catch { Write-Bad "Signed webhook was not accepted: $($_.Exception.Message)"; $fail++ }
    try { Invoke-RestMethod "$url/api/webhooks/github" -Method Post -Body $body -ContentType "application/json" -Headers @{ "X-GitHub-Event" = "ping"; "X-Hub-Signature-256" = "sha256=00" } -TimeoutSec 15 | Out-Null; Write-Bad "Unsigned webhook was accepted (should be rejected)"; $fail++ }
    catch { Write-Ok "Unsigned webhook rejected" }
  }
  try { Invoke-WebRequest "$url/api/live" -TimeoutSec 10 -UseBasicParsing | Out-Null; Write-Bad "Live stream answered without sign-in"; $fail++ }
  catch { if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { Write-Ok "Live stream endpoint up (requires sign-in)" } else { Write-Bad "Live stream endpoint: $($_.Exception.Message)"; $fail++ } }
  try {
    $hd = (Invoke-WebRequest "$url/" -TimeoutSec 15 -UseBasicParsing).Headers
    if ($hd["Content-Security-Policy"] -and $hd["Strict-Transport-Security"] -and $hd["X-Frame-Options"]) { Write-Ok "Security headers present (CSP, HSTS, frame protection)" } else { Write-Bad "Security headers missing on $url"; $fail++ }
  } catch { Write-Bad "Couldn't read headers from $url"; $fail++ }
  if (-not $h.backup.scheduled) { Write-Bad "Scheduled backups are off (BACKUP_INTERVAL_HOURS=0)"; $fail++ }
  elseif ($h.backup.stale) { Write-Bad "No recent backup (last: $(if ($h.backup.lastAt) { $h.backup.lastAt } else { 'never' })). Run: .\deploy\start.ps1 -Backup"; $fail++ }
  else { Write-Ok "Backups: $($h.backup.count) kept, last $($h.backup.lastAt) (folder $env:BACKUP_HOST_DIR)" }
  if ($h.monitoring.alertsConfigured) { Write-Ok "Alerts go to your ALERT_WEBHOOK_URL channel (test it in the Platform console)" } else { Write-Host "  [NOTE] No alert channel: set ALERT_WEBHOOK_URL (Slack, Teams or Discord webhook) in .env.local" -ForegroundColor Yellow }
  if ($h.monitoring.heartbeatConfigured) { Write-Ok "Heartbeat configured (an outside service notices if this PC goes quiet)" } else { Write-Host "  [NOTE] No heartbeat: set HEARTBEAT_URL so you hear about it when this PC is off (docs/MONITORING.md)" -ForegroundColor Yellow }
  if ($h.scheduler.started) { Write-Ok "Background sync running every $($h.scheduler.intervalSeconds)s (last: $($h.scheduler.lastSyncAt))" } else { Write-Bad "Background sync not started"; $fail++ }
  Write-Host ""
  if ($fail -eq 0) { Write-Host "All checks passed. Now run the demo script in docs/DEPLOY.md (section 4)." -ForegroundColor Green } else { Write-Host "$fail check(s) failed." -ForegroundColor Red; exit 1 }
  exit 0
}

# --------------------------------------------------------------------------- configure
if (-not (Test-Path $EnvFile)) {
  Write-Step "Creating .env.local (secrets are generated for you)"
  @(
    "# ReleaseIQ desktop deployment. Created by deploy/start.ps1. Never commit this file.",
    "GITHUB_CLIENT_ID=",
    "GITHUB_CLIENT_SECRET=",
    "SESSION_SECRET=$(New-Secret)",
    "WEBHOOK_SECRET=$(New-Secret)",
    "# Optional: stable URL with your own Cloudflare tunnel (then PUBLIC_URL=https://releaseiq.yourdomain.com)",
    "# GitHub usernames of the people who run this ReleaseIQ (Platform console), comma separated",
    "PLATFORM_ADMINS=",
    "TUNNEL_TOKEN=",
    "PUBLIC_URL=",
    "# Background safety-net sync interval (webhooks are instant)",
    "SYNC_INTERVAL_SECONDS=120"
  ) | Set-Content -Path $EnvFile -Encoding ascii
}
if (-not (Get-EnvValue "SESSION_SECRET")) { Set-EnvValue "SESSION_SECRET" (New-Secret) }
if (-not (Get-EnvValue "WEBHOOK_SECRET")) { Set-EnvValue "WEBHOOK_SECRET" (New-Secret) }
if ((Get-EnvValue "APP_URL") -like "http://localhost*") { Set-EnvValue "APP_URL" "" }   # the tunnel URL is discovered

# --------------------------------------------------------------------------- ports
$AppPort = Resolve-Port "RELEASEIQ_PORT" 3000 "releaseiq" 3000
$null = Resolve-Port "TUNNEL_METRICS_PORT" 2000 "tunnel" 2000
$Local = "http://localhost:$AppPort"

# --------------------------------------------------------------------------- start
if ($Pull) {
  $env:RELEASEIQ_IMAGE = "ghcr.io/jcel-c/releaseiq:latest"
  Write-Step "Pulling $env:RELEASEIQ_IMAGE"
  & docker pull $env:RELEASEIQ_IMAGE
  if ($LASTEXITCODE -ne 0) { Write-Host "Pull failed. The repo is private: run 'docker login ghcr.io' with a GitHub token that has read:packages, or run without -Pull to build locally." -ForegroundColor Yellow; exit 1 }
  Write-Step "Starting ReleaseIQ + Cloudflare tunnel ($(Get-Profile))"
  Invoke-Compose up --detach --no-build
} else {
  Write-Step "Building and starting ReleaseIQ + Cloudflare tunnel ($(Get-Profile)). The first build takes a few minutes."
  Invoke-Compose up --detach --build
}

Write-Step "Waiting for the app"
$null = Wait-Health
Write-Step "Waiting for the public URL"
$url = Get-TunnelUrl
if (-not $url) { throw "No public URL. For a named tunnel set PUBLIC_URL in .env.local." }
if (-not (Wait-AppSeesUrl $url)) { Write-Note "The app hasn't picked up the URL yet; it checks every 30 seconds." }
$callback = "$url/api/auth/github/callback"

# --------------------------------------------------------------------------- GitHub OAuth App
if (-not (Get-EnvValue "GITHUB_CLIENT_ID") -or -not (Get-EnvValue "GITHUB_CLIENT_SECRET")) {
  Write-Host ""
  Write-Host "One-time GitHub setup: create an OAuth App" -ForegroundColor Yellow
  Write-Host "  1. A browser tab opens on GitHub > Settings > Developer settings > New OAuth App"
  Write-Host "  2. Application name:          ReleaseIQ (desktop)"
  Write-Host "     Homepage URL:              $url"
  Write-Host "     Authorization callback URL: $callback   (copied to your clipboard)"
  Write-Host "  3. Register application > Generate a new client secret"
  try { Set-Clipboard -Value $callback } catch {}
  Start-Process "https://github.com/settings/applications/new"
  $id = Read-Host "  Client ID"
  $sec = Read-Host "  Client secret"
  if ($id -and $sec) {
    Set-EnvValue "GITHUB_CLIENT_ID" $id.Trim()
    Set-EnvValue "GITHUB_CLIENT_SECRET" $sec.Trim()
    Write-Step "Restarting the app with your GitHub settings (the tunnel and its URL stay up)"
    Invoke-Compose up --detach --no-build --force-recreate releaseiq
    $null = Wait-Health
    $null = Wait-AppSeesUrl $url
  } else {
    Write-Note "Skipped. ReleaseIQ runs with demo data; re-run this script to add GitHub later."
  }
}

# --------------------------------------------------------------------------- URL changed since last run?
$LastUrlFile = Join-Path $PSScriptRoot ".last-url"
$lastUrl = if (Test-Path $LastUrlFile) { (Get-Content $LastUrlFile -Raw).Trim() } else { "" }
if ($lastUrl -and $lastUrl -ne $url -and (Get-EnvValue "GITHUB_CLIENT_ID")) {
  Write-Host ""
  Write-Host "The public URL changed ($lastUrl -> $url)." -ForegroundColor Yellow
  Write-Host "  Update your GitHub OAuth App: Homepage URL = $url"
  Write-Host "                                Authorization callback URL = $callback (copied to clipboard)"
  Write-Host "  Repository webhooks are updated automatically."
  try { Set-Clipboard -Value $callback } catch {}
  Start-Process "https://github.com/settings/developers"
}
Set-Content -Path $LastUrlFile -Value $url -Encoding ascii

Write-Host ""
Write-Host "ReleaseIQ is live" -ForegroundColor Green
Write-Host "  Public URL (use this one): $url"
Write-Host "  Local:                     $Local"
Write-Host "  OAuth callback:            $callback"
if ((Get-Profile) -eq "quick") {
  Write-Note "Quick tunnel: the URL stays the same until the tunnel container restarts (PC reboot, Docker restart, -Stop)."
  Write-Note "If it changes, update the OAuth App's Homepage and callback URL. Webhooks are re-pointed automatically."
}
Write-Note "Next: .\deploy\start.ps1 -Check   then follow docs/DEPLOY.md"
Start-Process $url
