#!/usr/bin/env bash
# Browser suites against a built web app and API with disposable databases.
#
#   scripts/ci/e2e.sh public|gated|workspaces|acceptance
#
# Needs PostgreSQL on 127.0.0.1:55432 (user/password postgres) and `pnpm build`
# run with NEXT_PUBLIC_API_URL=http://127.0.0.1:3191. Every database named here
# is dropped and recreated, so never point this at anything you want to keep.
# Without a local psql: OORO_E2E_PSQL="docker exec <container> psql -U postgres".
# Every credential below is a throwaway value for this loopback stack.
set -uo pipefail
cd "$(dirname "$0")/../.."

mode=${1:?usage: e2e.sh public|gated|workspaces|acceptance}
logs=test-results/ci-logs
mkdir -p "$logs"

export PGPASSWORD=postgres
export OORO_BACKEND_API_URL=http://127.0.0.1:3191
export NEXT_PUBLIC_API_URL=http://127.0.0.1:3191
export OORO_SESSION_SECRET=ci-only-session-secret-at-least-32-characters-long
export JWT_SECRET=ci-only-admin-secret-at-least-32-characters-long
export SEO_PUBLISH_SECRET=ci-only-seo-publish-test-secret-1234567890
export SEO_TEST_PUBLISH_SECRET=$SEO_PUBLISH_SECRET
export SEO_INDEXNOW_ENABLED=false
# The platform account tests sign in as this user, the configured primary owner.
export OORO_PRIMARY_OWNER_USER_ID=0f0f0f0f-1111-4222-8333-444444444444
export RAZORPAY_WEBHOOK_SECRET=synthetic-webhook-secret
export OORO_PAYOUT_DATA_KEY=ci-only-payout-data-key-at-least-32-characters
# The live map test needs the socket, which is off by default everywhere.
export OORO_LIVE_TRACKING_ENABLED=true
export OORO_LIVE_TRACKING_PUBLIC_URL=ws://127.0.0.1:3191/api/live-tracking
export DOCUMENT_STORAGE_DIR="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ooro-e2e-documents"

database_url() { echo "postgresql://postgres:postgres@127.0.0.1:55432/$1?schema=public"; }
psql_admin() { ${OORO_E2E_PSQL:-psql -h 127.0.0.1 -p 55432 -U postgres} -q -v ON_ERROR_STOP=1 -d postgres "$@"; }

api_pid=
web_pid=
stop_stack() {
  for pid in $web_pid $api_pid; do kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; done
  api_pid=
  web_pid=
}
trap stop_stack EXIT

# start_stack <database> <web port>: a fresh migrated database, the API and the web app.
start_stack() {
  stop_stack
  export DATABASE_URL
  DATABASE_URL=$(database_url "$1")
  export ADMIN_WEB_BASE_URL="http://localhost:$2"
  export CORS_ORIGINS="http://127.0.0.1:$2,http://localhost:$2"
  psql_admin -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1" || exit 1
  pnpm --filter @ooro/api exec prisma migrate deploy >"$logs/migrate-$1.log" || exit 1
  if curl -s -o /dev/null "http://127.0.0.1:3191/health" || curl -s -o /dev/null "http://127.0.0.1:$2/"; then
    echo "Port 3191 or $2 is already in use; refusing to test against someone else's server." >&2
    exit 1
  fi
  # NODE_ENV is named because uploads are accepted without a malware scanner only in development and test.
  (cd apps/api && NODE_ENV=test PORT=3191 exec node dist/standalone.js) >"$logs/api-$1.log" 2>&1 &
  api_pid=$!
  node_modules/.bin/next "${WEB_COMMAND:-start}" -p "$2" >"$logs/web-$1.log" 2>&1 &
  web_pid=$!
  for _ in $(seq 1 90); do
    curl -sf -o /dev/null "http://127.0.0.1:3191/health" && curl -sf -o /dev/null "http://127.0.0.1:$2/" && return
    sleep 1
  done
  echo "Stack did not start; see $logs" >&2
  tail -n 40 "$logs/api-$1.log" "$logs/web-$1.log" >&2
  exit 1
}

failed=()
# run <name> <playwright args...>: fails on test failures and on any skipped test.
run() {
  local name=$1
  shift
  local log="$logs/$name.log"
  echo "== $name"
  if ! pnpm exec playwright test "$@" --workers=1 --forbid-only --output="test-results/$name" 2>&1 | tee "$log"; then
    failed+=("$name")
  elif grep -qE '^ +[0-9]+ (skipped|did not run|flaky)' "$log"; then
    echo "$name: tests were skipped; every test in this suite must run." >&2
    failed+=("$name (skipped tests)")
  fi
}

# Specs that need their own flag and database: spec:database:flag
gated=(
  admin-layout-studio-map:ooro_audit:OORO_ADMIN_UI_BROWSER_TESTS
  audit-filter:ooro_audit:OORO_AUDIT_FILTER_BROWSER_TESTS
  careers-hiring-flow:ooro_hiring:OORO_HIRING_BROWSER_TESTS
  configured-forecast-minimum:ooro_forecast:OORO_CONFIGURED_FORECAST_TESTS
  fleet-workspace:ooro_fleet:OORO_FLEET_BROWSER_TESTS
)

case $mode in
  public)
    # Everything not listed as gated, so a new spec is picked up automatically.
    specs=()
    for spec in tests/e2e/*.spec.ts; do
      name=$(basename "$spec" .spec.ts)
      [[ " ${gated[*]} " == *" $name:"* ]] || specs+=("$spec")
    done
    # Several specs grant browser permissions to 127.0.0.1:3137, the config default.
    start_stack ooro_test_platform 3137
    export OORO_PLATFORM_TEST_URL=http://127.0.0.1:3137
    export OORO_PLATFORM_TEST_DATABASE=$DATABASE_URL
    PLAYWRIGHT_BASE_URL=$OORO_PLATFORM_TEST_URL run e2e "${specs[@]}"
    export DOCUMENT_UPLOADS_ENABLED=true   # staff document decisions are part of this suite
    start_stack ooro_test_platform 3000
    export OORO_PLATFORM_TEST_URL=http://localhost:3000
    run platform --config playwright.platform.config.ts
    ;;
  gated)
    for entry in "${gated[@]}"; do
      IFS=: read -r spec database flag <<<"$entry"
      start_stack "$database" 3137
      export "$flag=true"
      PLAYWRIGHT_BASE_URL=http://127.0.0.1:3137 run "$spec" "tests/e2e/$spec.spec.ts"
      unset "$flag"
    done
    ;;
  workspaces)
    # Component workspaces use their own preview server; the production and
    # routing specs additionally need the real app on 127.0.0.1:3000.
    start_stack ooro_dashboard 3000
    export OORO_WORKSPACE_TEST_URL=http://127.0.0.1:3000
    export OORO_WORKSPACE_TEST_DATABASE=$DATABASE_URL
    export OORO_TEST_NEXT=true
    run workspaces --config playwright.workspaces.config.ts
    ;;
  acceptance)
    # Campaign journeys upload creatives, which only a development server can store without R2.
    # This overwrites .next, so build again before running another mode.
    WEB_COMMAND=dev
    # Empty values win over any local env file, so a run can never write to real object storage.
    export R2_ACCOUNT_ID= R2_BUCKET_NAME= R2_ACCESS_KEY_ID= R2_SECRET_ACCESS_KEY= PUBLIC_ASSET_BASE_URL=
    start_stack ooro_test_platform_acceptance 3000
    export OORO_PLATFORM_TEST_URL=http://localhost:3000
    export OORO_PLATFORM_TEST_DATABASE=$DATABASE_URL
    run acceptance --config playwright.acceptance.config.ts
    ;;
  *)
    echo "Unknown mode: $mode" >&2
    exit 2
    ;;
esac

if ((${#failed[@]})); then
  printf 'Failed suite: %s\n' "${failed[@]}" >&2
  exit 1
fi
