#!/bin/bash
# ReleaseIQ on the Azure VM: what deploy/start.ps1 is on the desktop. Runs as root; the Deploy workflow
# (.github/workflows/deploy.yml) calls it through "az vm run-command", so there's no SSH.
#
#   riq.sh install [git-ref]          fetch compose.yml (and this script) at that ref; set up the backup timer
#   riq.sh secrets                    write the app's settings from Key Vault into /srv/releaseiq/config
#   riq.sh deploy <version> [--allow-empty]
#                                     run that image (v1.2.0, sha-abc1234 or latest); back up first; roll back
#                                     by itself if it isn't healthy within 3 minutes. Refuses to start without a
#                                     database unless --allow-empty (so an empty server never takes the tunnel)
#   riq.sh rollback                   go back to the image that ran before the last deploy
#   riq.sh status | logs [lines] | check
#   riq.sh backup                     back up now, verify, copy to Blob storage
#   riq.sh backups                    list backups here and in Blob storage
#   riq.sh sync-backups               copy new backups to Blob storage (hourly timer)
#   RIQ_CONFIRM=RESTORE riq.sh restore <file.riqbak|latest> [version]
#                                     replace the database with a backup (fetched from Blob storage if it
#                                     isn't here); the current database is kept next to it
set -euo pipefail

CONF=/etc/releaseiq/azure.env
DIR=/opt/releaseiq
DATA=/srv/releaseiq
CFG=$DATA/config
STATE=$DATA/state
BACKUPS=$DATA/backups
LOCAL=http://127.0.0.1:3000
XMS_VERSION=2023-11-03

say() { printf '==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# ------------------------------------------------------------------ pure helpers (tests/azure.test.mts)
# Key Vault secret names allow only letters, digits and dashes: SESSION-SECRET holds SESSION_SECRET.
env_name() { printf '%s' "$1" | tr '-' '_'; }
# Git tag v1.2.0 → image tag 1.2.0 (docker/metadata-action semver); sha-… and latest pass through.
image_tag() { case "$1" in v[0-9]*) printf '%s' "${1#v}" ;; *) printf '%s' "$1" ;; esac; }
valid_version() { [[ "$1" =~ ^(v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?|sha-[0-9a-f]{7,40}|latest)$ ]]; }
valid_ref() { [[ "$1" =~ ^[0-9a-f]{40}$ || "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$ ]]; }
valid_backup() { [[ "$1" == latest || "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,200}\.riqbak$ ]]; }
# A value goes into a compose env file in single quotes (taken literally), so it can't hold ' or a newline.
env_line() {
  local key="$1" value="$2"
  [[ "$value" == *"'"* || "$value" == *$'\n'* ]] && return 1
  printf "%s='%s'\n" "$key" "$value"
}

# ------------------------------------------------------------------ plumbing
load_conf() {
  [ -f "$CONF" ] || die "$CONF missing (the VM wasn't set up by main.bicep)"
  set -a
  # shellcheck source=/dev/null
  . "$CONF"
  set +a
}
compose() { docker compose -p releaseiq -f "$DIR/compose.yml" --env-file "$STATE/image.env" "$@"; }
current_image() { [ -f "$STATE/image.env" ] && sed -n 's/^RELEASEIQ_IMAGE=//p' "$STATE/image.env" || true; }
previous_image() { [ -f "$STATE/previous.env" ] && sed -n 's/^RELEASEIQ_IMAGE=//p' "$STATE/previous.env" || true; }
running() { [ -n "$(compose ps -q --status running releaseiq 2>/dev/null)" ]; }
backup_tool() { if running; then compose exec -T releaseiq node --no-warnings scripts/backup.mjs "$@"; else compose run --rm --no-deps -T releaseiq node --no-warnings scripts/backup.mjs "$@"; fi; }

token() { # managed identity token for a resource (no keys on this machine)
  curl -fsS -H Metadata:true --retry 3 \
    "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=$1" | jq -r .access_token
}

healthy() { curl -fsS --max-time 5 "$LOCAL/api/health" 2>/dev/null | jq -e '.ok == true' >/dev/null 2>&1; }
wait_healthy() {
  local _
  for _ in $(seq 1 "${1:-36}"); do healthy && return 0; sleep 5; done
  return 1
}

use_image() { printf 'RELEASEIQ_IMAGE=%s\n' "$1" > "$STATE/image.env.tmp" && mv "$STATE/image.env.tmp" "$STATE/image.env"; }

pull() {
  local image="$1"
  if [ -s "$CFG/ghcr.token" ]; then docker login ghcr.io -u releaseiq --password-stdin < "$CFG/ghcr.token" >/dev/null; fi
  say "Pulling $image"
  docker pull -q "$image" >/dev/null || die "Couldn't pull $image. Does that version exist (tags v*, sha-…, latest)? Is the package public, or is GHCR-TOKEN set in Key Vault?"
}

# ------------------------------------------------------------------ commands
cmd_install() {
  load_conf
  local ref="${1:-$BOOTSTRAP_REF}"
  valid_ref "$ref" || die "Invalid git ref: $ref"
  mkdir -p "$DIR" "$CFG" "$STATE" "$BACKUPS" "$DATA/data"
  chown 1000:1000 "$DATA/data" "$BACKUPS"
  chmod 700 "$CFG" "$STATE"
  local f
  for f in compose.yml riq.sh; do
    curl -fsSL --retry 3 "$RAW_BASE/$ref/deploy/azure/$f" -o "$DIR/$f.new"
    mv "$DIR/$f.new" "$DIR/$f"
  done
  chmod 700 "$DIR/riq.sh"
  cat > /etc/systemd/system/releaseiq-backup-sync.service <<'EOF'
[Unit]
Description=Copy ReleaseIQ backups to Azure Blob storage
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=/opt/releaseiq/riq.sh sync-backups
EOF
  cat > /etc/systemd/system/releaseiq-backup-sync.timer <<'EOF'
[Unit]
Description=Copy ReleaseIQ backups to Azure Blob storage every hour

[Timer]
OnCalendar=hourly
RandomizedDelaySec=300
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now releaseiq-backup-sync.timer >/dev/null
  say "Installed scripts from $ref"
}

cmd_secrets() {
  load_conf
  local tok url page names name value count=0 skipped=()
  tok=$(token https://vault.azure.net)
  url="https://$KEY_VAULT.vault.azure.net/secrets?api-version=7.4"
  names=""
  while [ -n "$url" ]; do
    page=$(curl -fsS -H "Authorization: Bearer $tok" "$url")
    names+=$(jq -r '.value[] | select(.attributes.enabled) | .id | split("/") | last' <<<"$page")$'\n'
    url=$(jq -r '.nextLink // empty' <<<"$page")
  done
  umask 077
  : > "$CFG/app.env.tmp"; : > "$CFG/tunnel.env.tmp"; rm -f "$CFG/ghcr.token.tmp"
  while read -r name; do
    [ -n "$name" ] || continue
    value=$(curl -fsS -H "Authorization: Bearer $tok" "https://$KEY_VAULT.vault.azure.net/secrets/$name?api-version=7.4" | jq -r .value)
    case "$name" in
      GHCR-TOKEN) printf '%s' "$value" > "$CFG/ghcr.token.tmp"; continue ;;
      TUNNEL-TOKEN) env_line TUNNEL_TOKEN "$value" >> "$CFG/tunnel.env.tmp" || { skipped+=("$name"); continue; } ;;
    esac
    if env_line "$(env_name "$name")" "$value" >> "$CFG/app.env.tmp"; then count=$((count + 1)); else skipped+=("$name"); fi
  done <<<"$names"
  mv "$CFG/app.env.tmp" "$CFG/app.env"; mv "$CFG/tunnel.env.tmp" "$CFG/tunnel.env"
  if [ -f "$CFG/ghcr.token.tmp" ]; then mv "$CFG/ghcr.token.tmp" "$CFG/ghcr.token"; else rm -f "$CFG/ghcr.token"; fi
  say "Settings from Key Vault $KEY_VAULT: $count"
  [ ${#skipped[@]} -eq 0 ] || say "Skipped (value has a quote or line break): ${skipped[*]}"
  local missing=()
  for name in SESSION_SECRET WEBHOOK_SECRET GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET PUBLIC_URL; do
    grep -q "^$name=" "$CFG/app.env" || missing+=("$name")
  done
  grep -q '^TUNNEL_TOKEN=' "$CFG/tunnel.env" || missing+=("TUNNEL_TOKEN")
  [ ${#missing[@]} -eq 0 ] || { say "Missing in Key Vault: ${missing[*]} (names use dashes, e.g. SESSION-SECRET)"; return 1; }
}

cmd_deploy() {
  load_conf
  local version="${1:-}" allow_empty="${2:-}"
  valid_version "$version" || die "Invalid version '$version' (use v1.2.0, sha-abc1234 or latest)"
  if [ ! -f "$DATA/data/releaseiq.db" ] && [ "$allow_empty" != "--allow-empty" ]; then
    die "There's no database on this server yet. Restore your backup first (action: restore), or deploy with allow_empty to start with no data."
  fi
  cmd_secrets
  local image prev
  image="$IMAGE_REPOSITORY:$(image_tag "$version")"
  prev=$(current_image)
  pull "$image"
  if [ -n "$prev" ] && running; then
    say "Backing up before the update"
    backup_tool create || say "Backup before the update failed; carrying on (the last daily backup still exists)"
  fi
  use_image "$image"
  say "Starting $image"
  compose up -d --remove-orphans
  if wait_healthy 36; then
    [ -n "$prev" ] && [ "$prev" != "$image" ] && printf 'RELEASEIQ_IMAGE=%s\n' "$prev" > "$STATE/previous.env"
    say "Healthy: $(docker image inspect --format '{{index .RepoDigests 0}}' "$image" 2>/dev/null || echo "$image")"
    cmd_sync_backups || true
    return 0
  fi
  compose logs --tail 80 --no-color releaseiq || true
  if [ -n "$prev" ] && [ "$prev" != "$image" ]; then
    say "Not healthy after 3 minutes: rolling back to $prev"
    use_image "$prev"
    compose up -d --remove-orphans
    wait_healthy 36 && die "Rolled back to $prev; $image was not deployed." || die "Rolled back to $prev, but it isn't healthy either. Check: riq.sh logs"
  fi
  die "$image isn't healthy. Check: riq.sh logs"
}

cmd_rollback() {
  load_conf
  local prev cur
  prev=$(previous_image); cur=$(current_image)
  [ -n "$prev" ] || die "No earlier version recorded on this server."
  cmd_secrets
  pull "$prev"
  use_image "$prev"
  printf 'RELEASEIQ_IMAGE=%s\n' "$cur" > "$STATE/previous.env"
  compose up -d --remove-orphans
  wait_healthy 36 || die "$prev isn't healthy. Check: riq.sh logs"
  say "Rolled back to $prev (was $cur)"
}

cmd_status() {
  load_conf
  say "Image: $(current_image || true)   previous: $(previous_image || true)"
  [ -f "$STATE/image.env" ] && compose ps || say "Not deployed yet"
  curl -fsS --max-time 5 "$LOCAL/api/health" | jq . || say "App is not answering on $LOCAL"
  df -h "$DATA" | tail -1 | awk '{print "==> Data disk: " $3 " used of " $2 " (" $5 ")"}'
}

cmd_logs() { load_conf; compose logs --tail "${1:-200}" --no-color; }

cmd_check() {
  load_conf
  local fail=0 h url
  h=$(curl -fsS --max-time 5 "$LOCAL/api/health" || true)
  if jq -e '.ok == true' >/dev/null 2>&1 <<<"$h"; then say "OK   app healthy"; else say "FAIL app not healthy"; return 1; fi
  url=$(jq -r .publicUrl <<<"$h")
  if curl -fsS --max-time 15 "$url/api/health" | jq -e '.ok == true' >/dev/null 2>&1; then say "OK   reachable at $url"; else say "FAIL not reachable at $url"; fail=$((fail + 1)); fi
  if [ -n "$(compose ps -q --status running tunnel)" ]; then say "OK   tunnel running"; else say "FAIL tunnel not running"; fail=$((fail + 1)); fi
  if jq -e '.backup.stale == false and .backup.failing == false' >/dev/null 2>&1 <<<"$h"; then say "OK   backups ($(jq -r .backup.count <<<"$h") kept, last $(jq -r .backup.lastAt <<<"$h"))"; else say "FAIL no recent backup"; fail=$((fail + 1)); fi
  if systemctl is-active --quiet releaseiq-backup-sync.timer; then say "OK   off-machine copy every hour"; else say "FAIL backup copy timer off"; fail=$((fail + 1)); fi
  [ "$fail" -eq 0 ]
}

cmd_backup() {
  load_conf
  running || die "ReleaseIQ isn't running."
  backup_tool create
  backup_tool verify latest
  cmd_sync_backups
}

blob_list() {
  local tok
  tok=$(token https://storage.azure.com/)
  curl -fsS -H "Authorization: Bearer $tok" -H "x-ms-version: $XMS_VERSION" \
    "https://$STORAGE_ACCOUNT.blob.core.windows.net/$BACKUP_CONTAINER?restype=container&comp=list" \
    | grep -o '<Name>[^<]*</Name>' | sed 's/<[^>]*>//g'
}

cmd_backups() {
  load_conf
  say "On this server"
  if [ -f "$STATE/image.env" ]; then backup_tool list || true; else ls -1t "$BACKUPS"/*.riqbak 2>/dev/null || echo "  none"; fi
  say "In Blob storage ($STORAGE_ACCOUNT/$BACKUP_CONTAINER)"
  blob_list | grep '\.riqbak$' | sort -r || echo "  none"
}

cmd_sync_backups() {
  load_conf
  local tok f name code n=0
  tok=$(token https://storage.azure.com/)
  touch "$STATE/uploaded.list"
  for f in "$BACKUPS"/*.riqbak "$BACKUPS"/*.json; do
    [ -f "$f" ] || continue
    name=$(basename "$f")
    grep -qxF "$name" "$STATE/uploaded.list" && continue
    code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT --data-binary "@$f" \
      -H "Authorization: Bearer $tok" -H "x-ms-version: $XMS_VERSION" -H "x-ms-blob-type: BlockBlob" \
      -H "If-None-Match: *" -H "Content-Type: application/octet-stream" \
      "https://$STORAGE_ACCOUNT.blob.core.windows.net/$BACKUP_CONTAINER/$name")
    case "$code" in
      201) n=$((n + 1)); echo "$name" >> "$STATE/uploaded.list" ;;
      409|412) echo "$name" >> "$STATE/uploaded.list" ;;
      *) die "Upload of $name failed (HTTP $code)" ;;
    esac
  done
  say "Copied $n new file(s) to Blob storage"
}

fetch_backup() {
  local name="$1" tok code base
  tok=$(token https://storage.azure.com/)
  say "Fetching $name from Blob storage"
  code=$(curl -sS -o "$BACKUPS/$name.part" -w '%{http_code}' -H "Authorization: Bearer $tok" -H "x-ms-version: $XMS_VERSION" \
    "https://$STORAGE_ACCOUNT.blob.core.windows.net/$BACKUP_CONTAINER/$name")
  [ "$code" = 200 ] || { rm -f "$BACKUPS/$name.part"; die "$name isn't in Blob storage (HTTP $code). List them with: riq.sh backups"; }
  mv "$BACKUPS/$name.part" "$BACKUPS/$name"
  base="${name%.riqbak}"
  curl -fsS -o "$BACKUPS/$base.json" -H "Authorization: Bearer $tok" -H "x-ms-version: $XMS_VERSION" \
    "https://$STORAGE_ACCOUNT.blob.core.windows.net/$BACKUP_CONTAINER/$base.json" 2>/dev/null || rm -f "$BACKUPS/$base.json"
  chown 1000:1000 "$BACKUPS/$name" "$BACKUPS/$base.json" 2>/dev/null || true
}

cmd_restore() {
  load_conf
  local name="${1:-}" version="${2:-}"
  valid_backup "$name" || die "Give a backup file name (….riqbak) or latest"
  [ "${RIQ_CONFIRM:-}" = RESTORE ] || die "Restoring replaces all current data. Confirm with RESTORE."
  cmd_secrets
  if [ -n "$version" ]; then
    valid_version "$version" || die "Invalid version '$version'"
    pull "$IMAGE_REPOSITORY:$(image_tag "$version")"
    use_image "$IMAGE_REPOSITORY:$(image_tag "$version")"
  elif [ -f "$STATE/image.env" ]; then
    pull "$(current_image)"
  else
    die "No version deployed yet: give the version to run (e.g. latest)."
  fi
  if [ "$name" != latest ] && [ ! -f "$BACKUPS/$name" ]; then fetch_backup "$name"; fi
  backup_tool verify "$name" || die "That backup can't be used; nothing was changed."
  say "Restoring $name (the current database is kept next to it)"
  compose stop releaseiq >/dev/null 2>&1 || true
  local ok=0
  compose run --rm --no-deps -T releaseiq node --no-warnings scripts/backup.mjs restore "$name" || ok=1
  compose up -d --remove-orphans
  [ "$ok" -eq 0 ] || die "Restore failed; started again with the data it had."
  wait_healthy 36 || die "Restored, but the app isn't healthy. Check: riq.sh logs"
  say "Restored and running. Open the Audit screen to check the audit chain."
}

usage() { sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; }

main() {
  local cmd="${1:-}"; shift || true
  [ "$(id -u)" -eq 0 ] || [ -z "$cmd" ] || die "Run as root (sudo)."
  case "$cmd" in
    install) cmd_install "$@" ;;
    secrets) cmd_secrets ;;
    deploy) cmd_deploy "$@" ;;
    rollback) cmd_rollback ;;
    status) cmd_status ;;
    logs) cmd_logs "$@" ;;
    check) cmd_check ;;
    backup) cmd_backup ;;
    backups) cmd_backups ;;
    sync-backups) cmd_sync_backups ;;
    restore) cmd_restore "$@" ;;
    *) usage; [ -z "$cmd" ] || exit 2 ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
