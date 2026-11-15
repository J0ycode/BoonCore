#!/usr/bin/env bash
# One-time VPS setup (Ubuntu 24.04). Run as root: bash server-setup.sh
set -euo pipefail

apt-get update
apt-get install -y ca-certificates curl ufw unattended-upgrades

if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

# SSH is allowed before the firewall is enabled, so the current session is never cut off.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

mkdir -p /opt/boonbaby /opt/boonbaby-backups
echo "Setup done."
