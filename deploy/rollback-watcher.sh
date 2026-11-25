#!/usr/bin/env bash
# Carries out rollback requests made on the ops Releases page. Runs on the server every minute (boonbaby-rollback.timer)
# as the `deploy` user. The API never touches Docker: it only inserts a PENDING "ReleaseRollback" row, and this script
# claims it, checks the target against releases/releases.json, re-tags the images to that release and restarts them.
# Migrations are never rolled back: newer ones stay applied (the ops page makes the developer confirm this).
set -euo pipefail

cd "${BOONBABY_DIR:-/opt/boonbaby}"
compose=(docker compose -f docker-compose.prod.yml)
releases=releases/releases.json
log=releases/rollbacks.log
mkdir -p releases

# One run at a time: a rollback can take longer than the timer interval.
exec 9>releases/.rollback.lock
flock -n 9 || exit 0

say() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$log"; }

# SQL on stdin, run inside the db container with its own credentials. Unaligned, tuples only, quiet.
psql_db() { "${compose[@]}" exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -qAt -F "|"'; }
sql() { printf '%s\n' "$1" | psql_db; }

# finish <id> <DONE|FAILED> <detail>. id is digits only (checked by the caller); quotes in detail are escaped.
finish() {
  local detail=${3//\'/\'\'}
  sql "UPDATE \"ReleaseRollback\" SET status = '$2', \"finishedAt\" = now() AT TIME ZONE 'UTC', detail = '${detail:0:300}' WHERE id = $1;" >/dev/null
  say "rollback #$1 $2: $3"
}

# Requests nobody picked up in 30 minutes never fire by surprise; a run killed midway does not block the next one.
sql "UPDATE \"ReleaseRollback\" SET status = 'FAILED', \"finishedAt\" = now() AT TIME ZONE 'UTC',
       detail = 'Not picked up within 30 minutes. Is the rollback watcher installed on the server?'
     WHERE status = 'PENDING' AND \"createdAt\" < now() AT TIME ZONE 'UTC' - interval '30 minutes';
     UPDATE \"ReleaseRollback\" SET status = 'FAILED', \"finishedAt\" = now() AT TIME ZONE 'UTC',
       detail = 'The watcher stopped during this rollback. Check the server and releases/rollbacks.log.'
     WHERE status = 'RUNNING' AND \"startedAt\" < now() AT TIME ZONE 'UTC' - interval '20 minutes';" >/dev/null

claimed=$(sql "UPDATE \"ReleaseRollback\" SET status = 'RUNNING', \"startedAt\" = now() AT TIME ZONE 'UTC'
  WHERE id = (SELECT id FROM \"ReleaseRollback\" WHERE status = 'PENDING' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING id, \"targetSha\";" | grep -E '^[0-9]+\|' | head -n 1 || true)
[ -n "$claimed" ] || exit 0

id=${claimed%%|*}
sha=${claimed#*|}
if ! [[ $id =~ ^[0-9]+$ ]]; then
  say "ignored a malformed claim"
  exit 1
fi
say "rollback #$id claimed, target $sha"

if ! [[ $sha =~ ^[0-9a-f]{40}$ ]]; then
  finish "$id" FAILED "Target is not a full git sha."
  exit 0
fi
if ! python3 - "$releases" "$sha" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1]))
except Exception:
    sys.exit(1)
sys.exit(0 if any(isinstance(r, dict) and r.get("sha") == sys.argv[2] for r in data.get("releases", [])) else 1)
PY
then
  finish "$id" FAILED "Release ${sha:0:7} is not in releases.json."
  exit 0
fi
for image in boonbaby-api boonbaby-web; do
  if ! docker image inspect "$image:$sha" >/dev/null 2>&1; then
    finish "$id" FAILED "Image $image:${sha:0:7} is no longer on the server (only the last 10 releases are kept)."
    exit 0
  fi
done

# Migrations applied in the database that the target release does not know: they stay applied.
applied=$(sql 'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;' || true)
newer=$(printf '%s\n' "$applied" | python3 -c '
import json, sys
known = set()
for r in json.load(open(sys.argv[1])).get("releases", []):
    if isinstance(r, dict) and r.get("sha") == sys.argv[2]:
        known = set(r.get("migrations", []))
print(sum(1 for m in sys.stdin.read().split() if m not in known))' "$releases" "$sha")

prev_api=$(docker image inspect -f '{{.Id}}' boonbaby-api:latest)
prev_web=$(docker image inspect -f '{{.Id}}' boonbaby-web:latest)

# The API answers /api/version with the sha baked into its image, so this proves the target code is the one serving.
# Releases before versioning answer {version: <sha>}; later ones {version: "V1.4", commit: <sha>}.
api_serves() {
  local want=$1 i
  for i in $(seq 1 30); do
    if "${compose[@]}" exec -T api node -e '
      fetch("http://localhost:4000/api/version").then((r) => r.json())
        .then((j) => process.exit((j.commit ?? j.version) === process.argv[1] ? 0 : 1)).catch(() => process.exit(1))' "$want" >/dev/null 2>&1; then
      return 0
    fi
    sleep 3
  done
  return 1
}

docker tag "boonbaby-api:$sha" boonbaby-api:latest
docker tag "boonbaby-web:$sha" boonbaby-web:latest
if "${compose[@]}" up -d --no-build api web >>"$log" 2>&1 && api_serves "${sha:0:7}"; then
  echo "$sha" >releases/current
  finish "$id" DONE "Release ${sha:0:7} is live. Database not rolled back: $newer newer migration(s) stay applied."
else
  # Put the previous images back so the site is not left half rolled back.
  docker tag "$prev_api" boonbaby-api:latest
  docker tag "$prev_web" boonbaby-web:latest
  "${compose[@]}" up -d --no-build api web >>"$log" 2>&1 || true
  finish "$id" FAILED "Release ${sha:0:7} did not start; the previous release was put back. See releases/rollbacks.log on the server."
fi
