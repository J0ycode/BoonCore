#!/usr/bin/env bash
# Copies the source to the VPS, rebuilds the images and applies migrations.
# Usage (from the repo root): bash deploy/push.sh deploy@129.121.170.189 [ssh-key]
# Runs as the non-root `deploy` user (member of the docker group; root SSH accepts only the owner key).
set -euo pipefail
target=${1:?usage: deploy/push.sh user@host [ssh-key]}
key=${2:-$HOME/.ssh/boonbaby_deploy}
ssh_cmd=(ssh -i "$key" "$target")

tar czf - \
  --exclude=node_modules --exclude=dist --exclude=coverage --exclude=.git --exclude=.claude \
  --exclude=apps/api/src/generated --exclude=apps/api/uploads --exclude='.env' --exclude=logo \
  package.json package-lock.json tsconfig.base.json Dockerfile .dockerignore docker-compose.prod.yml apps packages deploy \
  | "${ssh_cmd[@]}" 'set -e
    mkdir -p /opt/boonbaby
    # Clear the old source first so files deleted locally do not linger. .env and the Docker volumes are untouched.
    rm -rf /opt/boonbaby/apps /opt/boonbaby/packages /opt/boonbaby/deploy
    tar xzf - -C /opt/boonbaby'

"${ssh_cmd[@]}" 'set -e
  cd /opt/boonbaby
  test -f .env || { echo "Missing /opt/boonbaby/.env"; exit 1; }
  docker compose -f docker-compose.prod.yml build
  docker compose -f docker-compose.prod.yml up -d db
  docker compose -f docker-compose.prod.yml run --rm api npx prisma migrate deploy
  docker compose -f docker-compose.prod.yml up -d
  docker image prune -f >/dev/null
  docker compose -f docker-compose.prod.yml ps'
