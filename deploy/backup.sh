#!/usr/bin/env bash
# Daily database + uploads backup, kept 14 days. Run as root by the systemd timer boonbaby-backup.timer (02:30 IST)
# from a root-owned copy at /usr/local/sbin/boonbaby-backup, never from the deploy-writable /opt/boonbaby tree.
# After editing this file, reinstall it as root: install -m 755 deploy/backup.sh /usr/local/sbin/boonbaby-backup
set -euo pipefail
cd /opt/boonbaby
out=/opt/boonbaby-backups
stamp=$(date +%Y%m%d-%H%M)

docker compose -f docker-compose.prod.yml exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$out/db-$stamp.dump"
docker run --rm -v boonbaby_uploads:/u:ro -v "$out":/b alpine tar czf "/b/uploads-$stamp.tgz" -C /u .

# Dumps contain customer data: owner-only, even though the folder is already 700.
chmod 600 "$out"/db-* "$out"/uploads-* 2>/dev/null || true
find "$out" -type f -mtime +14 -delete
