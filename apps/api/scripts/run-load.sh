#!/usr/bin/env bash
# Release workload from a committed tree, on its own ports and database. The harness starts the API and
# web app itself and refuses to measure any other server.
#   scripts/run-load.sh <name> <screens> <results-dir>
#   env: PHASES STORM_MODELS STEADY SOAK OORO_API_PROCESSES PROXY=1 LATENCY_MS TEMPLATE_DB PG_CONTAINER PG_PORT
set -euo pipefail
name=${1:?name} screens=${2:?screens} out=$(realpath -m "${3:?results directory}")/$1
container=${PG_CONTAINER:-ooro-ci-rec} pg_port=${PG_PORT:-55439} db=ooro_load_${name//[^a-z0-9]/_}
cd "$(dirname "$0")/.."
mkdir -p "$out"
[ -z "$(git status --porcelain)" ] || { echo "commit first: the results must belong to a commit"; exit 2; }
export NODE_ENV=test JWT_SECRET=load-only-admin-secret-at-least-32-characters-long OORO_SESSION_SECRET=load-only-session-secret-at-least-32-characters-long
export RAZORPAY_WEBHOOK_SECRET=load-only-webhook-secret OORO_PAYOUT_DATA_KEY=load-only-payout-data-key-at-least-32-characters PAYOUT_MINIMUM_MINOR=100 OORO_PRIMARY_OWNER_USER_ID=0f0f0f0f-1111-4222-8333-444444444444
export OORO_RADIUS_POLICY='{"latitude":12,"longitude":77,"version":1,"allocation":"EMPTY_PRIMARY_ONLY","billing":"COMPLETED_PLAY","overlap":"LEAST_RECENTLY_SERVED","entryMarginMeters":15,"coverageMeters":3000,"radii":[500],"pricePaise":100,"maxAgeSeconds":30,"maxAccuracyMeters":20}'
docker exec "$container" psql -U postgres -qc "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db ${TEMPLATE_DB:+TEMPLATE $TEMPLATE_DB}"
url="postgresql://postgres:postgres@127.0.0.1:$pg_port/$db?schema=public"
DATABASE_URL=$url npx prisma migrate deploy >"$out/migrate.log" 2>&1
export API_PORT=${API_PORT:-8091} WEB_PORT=${WEB_PORT:-3100}
if [ "${PROXY:-0}" = 1 ]; then
  scripts/load/proxy.sh start "$out" "$API_PORT" "$WEB_PORT"
  trap 'scripts/load/proxy.sh stop' EXIT
  export API_URL=https://localhost:8443 WEB_URL=https://localhost:8444 NODE_EXTRA_CA_CERTS="$out/tls.crt"
fi
commit=$(git rev-parse HEAD)
echo "commit $commit, database $db, ${screens} screens, output $out"
DATABASE_URL="$url&application_name=harness" PG_CONTAINER=$container COMMIT=$commit SCREENS=$screens OUT="$out" \
  npx tsx scripts/load-release.mts 2>&1 | tee "$out/run.log"
echo "api error lines: $(grep -c '"level":50' "$out/api.log" || true)"
