#!/usr/bin/env bash
# Runs the fleet workload against an API this script starts itself, from a committed tree, on its own
# port and database. It refuses to measure anything else.
#   scripts/run-load.sh <screens> <results-dir>     (PG_CONTAINER, PG_PORT, API_PORT may be overridden)
set -euo pipefail
screens=${1:?screens} out=$(realpath -m "${2:?results directory}")
container=${PG_CONTAINER:-ooro-ci-rec} pg_port=${PG_PORT:-55439} port=${API_PORT:-8091} db=ooro_load_$screens
cd "$(dirname "$0")/.."
mkdir -p "$out"
[ -z "$(git status --porcelain)" ] || { echo "commit first: the results must belong to a commit"; exit 2; }
commit=$(git rev-parse HEAD)
listener() { ss -ltnpH "sport = :$port" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2; }
[ -z "$(ss -ltnH "sport = :$port")" ] || { echo "port $port is in use (pid $(listener)): a stale server would be measured"; exit 2; }
docker exec "$container" psql -U postgres -qc "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db"
url="postgresql://postgres:postgres@127.0.0.1:$pg_port/$db?schema=public"
export NODE_ENV=test JWT_SECRET=load-only-admin-secret-at-least-32-characters-long OORO_SESSION_SECRET=load-only-session-secret-at-least-32-characters-long
DATABASE_URL=$url npx prisma migrate deploy >/dev/null
nonce=$RANDOM$RANDOM
# node directly, so the process we start is the process that listens and the one we stop.
DATABASE_URL="$url&application_name=api" PORT=$port LOAD_NONCE=$nonce node --import tsx src/standalone.ts > "$out/api-$screens.log" 2>&1 &
api=$!
trap 'kill $api 2>/dev/null || true; wait $api 2>/dev/null || true' EXIT
for _ in $(seq 60); do [ -n "$(listener)" ] && break; sleep 0.5; done
[ "$(listener)" = "$api" ] && tr '\0' '\n' < /proc/$api/environ | grep -qx "LOAD_NONCE=$nonce" || { echo "the API on port $port is not the one just started"; exit 2; }
echo "commit $commit, API pid $api on $port, database $db"
DATABASE_URL="$url&application_name=harness" API=http://127.0.0.1:$port API_PID=$api PG_CONTAINER=$container COMMIT=$commit SCREENS=$screens OUT="$out/results-$screens.json" \
  npx tsx scripts/load-fleet.mts | tee "$out/run-$screens.log"
kill -0 $api || { echo "the API stopped during the run"; exit 1; }
echo "api errors logged: $(grep -c '"level":50' "$out/api-$screens.log" || true)"
