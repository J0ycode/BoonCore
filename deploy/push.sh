#!/usr/bin/env bash
# Copies the source to the VPS, rebuilds the images and applies migrations.
# Usage (from the repo root): bash deploy/push.sh deploy@129.121.170.189 [ssh-key]
# Runs as the non-root `deploy` user (member of the docker group; root SSH accepts only the owner key).
# Each deploy is recorded in /opt/boonbaby/releases/releases.json (last 10, newest first) and its images are tagged
# boonbaby-api:<sha> and boonbaby-web:<sha>, so deploy/rollback-watcher.sh can put an earlier release back.
set -euo pipefail
target=${1:?usage: deploy/push.sh user@host [ssh-key]}
key=${2:-$HOME/.ssh/boonbaby_deploy}
ssh_cmd=(ssh -i "$key" "$target")

sha=$(git rev-parse HEAD)
deployer=$(git config user.name || true)
deployer=${deployer:-${USER:-${USERNAME:-unknown}}}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The server runs these files directly; a CR (Windows checkout) breaks bash and systemd, so refuse to ship one.
# Counted with tr and octal \015: Git Bash drops a $'\r' literal in scripts, so grep for it matches every file.
crlf=
for f in deploy/*.sh deploy/*.mjs deploy/*.service deploy/*.timer deploy/Caddyfile Dockerfile docker-compose.prod.yml; do
  [ "$(tr -cd '\015' <"$f" | wc -c)" -eq 0 ] || crlf="$crlf $f"
done
if [ -n "$crlf" ]; then
  echo "CRLF line endings in: $crlf" >&2
  echo "Fix (if those files have no uncommitted edits): rm <files> && git checkout -- <files>" >&2
  exit 1
fi

# The release entry is built here (git history lives on this machine), and written on the server only after a good deploy.
"${ssh_cmd[@]}" 'cat /opt/boonbaby/releases/releases.json 2>/dev/null || true' >"$work/previous.json"
node deploy/release-record.mjs "$work/previous.json" "$work/releases.json" "$deployer" >"$work/prune.txt"
prune=$(tr '\n' ' ' <"$work/prune.txt")

tar czf - \
  --exclude=node_modules --exclude=dist --exclude=coverage --exclude=.git --exclude=.claude \
  --exclude=apps/api/src/generated --exclude=apps/api/uploads --exclude='.env' --exclude=logo \
  package.json package-lock.json tsconfig.base.json Dockerfile .dockerignore docker-compose.prod.yml apps packages deploy \
  | "${ssh_cmd[@]}" 'set -e
    mkdir -p /opt/boonbaby
    # Clear the old source first so files deleted locally do not linger. .env and the Docker volumes are untouched.
    rm -rf /opt/boonbaby/apps /opt/boonbaby/packages /opt/boonbaby/deploy
    tar xzf - -C /opt/boonbaby'

# stdin carries the new releases.json; it is read first, before any docker command can consume it.
"${ssh_cmd[@]}" "set -e
  cd /opt/boonbaby
  test -f .env || { echo 'Missing /opt/boonbaby/.env'; exit 1; }
  mkdir -p releases
  cat > releases/releases.json.next
  RELEASE_SHA=$sha docker compose -f docker-compose.prod.yml build
  docker compose -f docker-compose.prod.yml up -d db
  docker compose -f docker-compose.prod.yml run --rm api npx prisma migrate deploy
  docker compose -f docker-compose.prod.yml up -d
  docker tag boonbaby-api:latest boonbaby-api:$sha
  docker tag boonbaby-web:latest boonbaby-web:$sha
  mv releases/releases.json.next releases/releases.json
  echo $sha > releases/current
  for old in $prune; do docker image rm boonbaby-api:\$old boonbaby-web:\$old >/dev/null 2>&1 || true; done
  docker image prune -f >/dev/null
  docker compose -f docker-compose.prod.yml ps" <"$work/releases.json"
echo "Released ${sha:0:7}"
