<#
  Copy ReleaseIQ's settings from .env.local on this PC into the Azure Key Vault (docs/AZURE.md).
  Values go straight from this file to Key Vault; they're never printed.

    az login
    .\deploy\azure\set-secrets.ps1 -VaultName <keyVaultName from the deployment output>
    .\deploy\azure\set-secrets.ps1 -VaultName <name> -Set "ALERT_WEBHOOK_URL=https://…"   # change one value
    .\deploy\azure\set-secrets.ps1 -VaultName <name> -Remove "HEARTBEAT_URL"               # remove one value

  Keep SESSION_SECRET and BACKUP_KEY exactly as they are: stored connector tokens and existing backups
  are encrypted with them.
#>
param(
  [Parameter(Mandatory = $true)][string]$VaultName,
  [string]$EnvFile = ".env.local",
  [string]$Set,
  [string]$Remove
)
$ErrorActionPreference = "Stop"

# Desktop-only settings that mean nothing on the Azure VM.
$DesktopOnly = @("BACKUP_HOST_DIR", "RELEASEIQ_PORT", "RELEASEIQ_IMAGE", "TUNNEL_METRICS_URL", "TUNNEL_METRICS_PORT", "DATABASE_PATH", "BACKUP_DIR")
# Settings the Azure VM should have whatever the desktop said.
$AzureDefaults = [ordered]@{ "LEGAL_HOSTING" = "Microsoft Azure, South Africa North region (Johannesburg)" }

if (-not (Get-Command az -ErrorAction SilentlyContinue)) { throw "Azure CLI not found. Install it: winget install Microsoft.AzureCLI, then run: az login" }

function Set-VaultValue([string]$Key, [string]$Value) {
  if ($Key -notmatch '^[A-Z][A-Z0-9_]*$') { throw "Unexpected setting name: $Key" }
  if ($Value -match "['`r`n]") { Write-Host "  [SKIP] $Key (value has a quote or line break)" -ForegroundColor Yellow; return }
  $name = $Key -replace '_', '-'   # Key Vault names allow dashes, not underscores
  $tmp = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($tmp, $Value, (New-Object Text.UTF8Encoding $false))
    az keyvault secret set --vault-name $VaultName --name $name --file $tmp --encoding utf-8 --output none
    if ($LASTEXITCODE -ne 0) { throw "Couldn't set $name in $VaultName" }
    Write-Host "  [OK] $Key" -ForegroundColor Green
  } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}

if ($Remove) {
  az keyvault secret delete --vault-name $VaultName --name ($Remove -replace '_', '-') --output none
  if ($LASTEXITCODE -ne 0) { exit 1 }
  Write-Host "Removed $Remove. Run the Deploy workflow (action: deploy) to apply it." ; exit 0
}
if ($Set) {
  $k, $v = $Set -split '=', 2
  Set-VaultValue $k.Trim() $v
  Write-Host "Run the Deploy workflow (action: deploy, same version) to apply it."; exit 0
}

if (-not (Test-Path $EnvFile)) { throw "$EnvFile not found. Run this from the ReleaseIQ folder (C:\dev\releaseIQ)." }
$values = [ordered]@{}
foreach ($line in Get-Content $EnvFile) {
  $t = $line.Trim()
  if (-not $t -or $t.StartsWith("#") -or -not $t.Contains("=")) { continue }
  $k, $v = $t -split '=', 2
  $k = $k.Trim(); $v = $v.Trim()
  if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) { $v = $v.Substring(1, $v.Length - 2) }
  if ($DesktopOnly -contains $k -or -not $v) { continue }
  $values[$k] = $v
}
foreach ($k in $AzureDefaults.Keys) { if (-not $values.Contains($k)) { $values[$k] = $AzureDefaults[$k] } }

foreach ($required in @("SESSION_SECRET", "WEBHOOK_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "PUBLIC_URL", "TUNNEL_TOKEN")) {
  if (-not $values.Contains($required)) { throw "$required is missing from $EnvFile. The Azure server needs it." }
}
if ($values["PUBLIC_URL"] -notlike "https://*") { throw "PUBLIC_URL must be your https address (the named Cloudflare tunnel's hostname)." }

Write-Host "Copying $($values.Count) settings from $EnvFile to Key Vault $VaultName"
foreach ($k in $values.Keys) { Set-VaultValue $k $values[$k] }
Write-Host ""
Write-Host "Done. Values were not printed. Next: docs/AZURE.md, step 5 (move the data)." -ForegroundColor Green
