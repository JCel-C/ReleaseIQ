#!/bin/bash
# First boot of the ReleaseIQ VM (passed as custom data by main.bicep; placeholders are filled in there).
# Installs Docker, mounts the data disk, writes where the settings live, and fetches deploy/azure/riq.sh.
# It does NOT start ReleaseIQ: that happens on the first deploy or restore from GitHub Actions
# (docs/AZURE.md), so an empty server never takes over the Cloudflare tunnel.
set -euo pipefail
exec > >(tee -a /var/log/releaseiq-bootstrap.log) 2>&1
echo "ReleaseIQ bootstrap $(date -u +%FT%TZ)"

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q docker.io docker-compose-v2 jq curl unattended-upgrades
systemctl enable --now docker

# Security updates install by themselves; reboot (if one needs it) at 02:30 UTC (04:30 in South Africa).
cat > /etc/apt/apt.conf.d/52releaseiq-upgrades <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "02:30";
EOF

# Data disk (LUN 0) → /srv/releaseiq. Formatted only if it has no file system yet.
disk=""
for p in /dev/disk/azure/data/by-lun/0 /dev/disk/azure/scsi1/lun0; do
  for _ in $(seq 1 30); do [ -e "$p" ] && break; sleep 2; done
  if [ -e "$p" ]; then disk=$(readlink -f "$p"); break; fi
done
[ -n "$disk" ] || { echo "Data disk not found"; exit 1; }
if ! blkid "$disk" >/dev/null 2>&1; then mkfs.ext4 -q -L riqdata "$disk"; fi
uuid=$(blkid -s UUID -o value "$disk")
mkdir -p /srv/releaseiq
grep -q "$uuid" /etc/fstab || echo "UUID=$uuid /srv/releaseiq ext4 defaults,nofail,discard 0 2" >> /etc/fstab
mount -a
mkdir -p /srv/releaseiq/data /srv/releaseiq/backups /srv/releaseiq/config /srv/releaseiq/state
chown 1000:1000 /srv/releaseiq/data /srv/releaseiq/backups   # the image runs as "node" (uid 1000)
chmod 700 /srv/releaseiq/config /srv/releaseiq/state

mkdir -p /etc/releaseiq /opt/releaseiq
cat > /etc/releaseiq/azure.env <<'EOF'
KEY_VAULT=__KEY_VAULT__
STORAGE_ACCOUNT=__STORAGE_ACCOUNT__
BACKUP_CONTAINER=__BACKUP_CONTAINER__
IMAGE_REPOSITORY=__IMAGE_REPOSITORY__
RAW_BASE=__RAW_BASE__
BOOTSTRAP_REF=__BOOTSTRAP_REF__
EOF

curl -fsSL --retry 5 "__RAW_BASE__/__BOOTSTRAP_REF__/deploy/azure/riq.sh" -o /opt/releaseiq/riq.sh
chmod 700 /opt/releaseiq/riq.sh
/opt/releaseiq/riq.sh install
echo "Bootstrap done. Next: set the settings in Key Vault and run the Deploy workflow (docs/AZURE.md)."
