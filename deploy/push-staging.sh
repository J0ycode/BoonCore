#!/usr/bin/env bash
# Deploys the current working tree to the TEST (staging) site on the VPS. See deploy/STAGING.md.
# Usage (from the repo root): bash deploy/push-staging.sh deploy@129.121.170.189 [--refresh-db] [ssh-key]
# No version bump, no tag, no release notes: those belong to deploy/push.sh, which releases the same commit to everyone.
# Touches only the boonbaby-staging compose project in /opt/boonbaby-staging. The live stack is read once, with
# --refresh-db: a pg_dump of the live database (read-only), loaded into the test database and then anonymised.
set -euo pipefail
target=${1:?usage: deploy/push-staging.sh user@host [--refresh-db] [ssh-key]}
shift
refresh=0
key=$HOME/.ssh/boonbaby_deploy
for arg in "$@"; do
  case $arg in
    --refresh-db) refresh=1 ;;
    -*) echo "Unknown option: $arg" >&2; exit 1 ;;
    *) key=$arg ;;
  esac
done
ssh_cmd=(ssh -i "$key" "$target")

# The server runs these files directly; a CR (Windows checkout) breaks bash, so refuse to ship one (see push.sh).
crlf=
for f in deploy/push-staging.sh deploy/staging-refresh-db.sh deploy/Caddyfile Dockerfile docker-compose.staging.yml; do
  [ "$(tr -cd '\015' <"$f" | wc -c)" -eq 0 ] || crlf="$crlf $f"
done
if [ -n "$crlf" ]; then
  echo "CRLF line endings in: $crlf" >&2
  exit 1
fi

sha=$(git rev-parse --short HEAD)
[ -z "$(git status --porcelain)" ] || sha="$sha-dirty"

tar czf - \
  --exclude=node_modules --exclude=dist --exclude=coverage --exclude=.git --exclude=.claude \
  --exclude=apps/api/src/generated --exclude=apps/api/uploads --exclude='.env' --exclude=logo \
  package.json package-lock.json tsconfig.base.json VERSION RELEASE_NOTES.md Dockerfile .dockerignore docker-compose.staging.yml apps packages deploy \
  | "${ssh_cmd[@]}" 'set -e
    mkdir -p /opt/boonbaby-staging/www
    # Old source is cleared so deleted files do not linger. .env, www and the Docker volumes are untouched.
    rm -rf /opt/boonbaby-staging/apps /opt/boonbaby-staging/packages /opt/boonbaby-staging/deploy
    tar xzf - -C /opt/boonbaby-staging'

"${ssh_cmd[@]}" "set -euo pipefail
  cd /opt/boonbaby-staging
  test -f .env || { echo 'Missing /opt/boonbaby-staging/.env (see deploy/STAGING.md)'; exit 1; }
  grep -q '^SHOP_DOMAIN=.' .env || { echo 'SHOP_DOMAIN missing from /opt/boonbaby-staging/.env'; exit 1; }
  docker network inspect boonbaby_default >/dev/null || { echo 'The live stack network boonbaby_default is missing'; exit 1; }
  compose='docker compose -f docker-compose.staging.yml'
  RELEASE_SHA=$sha RELEASE_VERSION=staging-$sha \$compose build staging-api staging-web
  \$compose up -d staging-db
  if [ $refresh = 1 ]; then
    bash deploy/staging-refresh-db.sh
  fi
  \$compose run --rm staging-api npx prisma migrate deploy
  \$compose run --rm staging-web
  \$compose up -d staging-api
  docker image prune -f >/dev/null
  \$compose ps"
echo "Test site updated ($sha)"
