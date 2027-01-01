#!/usr/bin/env bash
# The three API suites that need the PostgreSQL client programs, for Linux:
#   money-workflow-preflight, codex-migration-regression and backup-restore.
#
#   scripts/ci/postgres-tools.sh
#
# Needs PostgreSQL 16 on 127.0.0.1:55432 (user/password postgres, as scripts/ci/e2e.sh), Node 22,
# `pnpm install` and `pnpm --filter @ooro/api exec prisma generate`, and on the path: psql, pg_dump and
# pg_restore (version 16 or newer) and gpg. Debian/Ubuntu: postgresql-client-16 gnupg.
# It uses synthetic data only. It creates and drops its own database and login, so use a disposable server.
# A skipped test counts as a failure.
set -uo pipefail
cd "$(dirname "$0")/../../apps/api"

[ "$(uname -s)" = Linux ] || { echo "Run this on Linux: the backup suite checks file modes." >&2; exit 2; }
for tool in node psql pg_dump pg_restore gpg sha256sum; do
  command -v "$tool" >/dev/null || { echo "Missing program: $tool" >&2; exit 2; }
done
for tool in psql pg_dump pg_restore; do
  major=$("$tool" --version | grep -oE '[0-9]+' | head -1)
  [ "$major" -ge 16 ] || { echo "$tool is version $major; 16 or newer is needed." >&2; exit 2; }
done

export PGPASSWORD=postgres
database=ooro_test_pgtools
admin() { psql -h 127.0.0.1 -p 55432 -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
logs=../../test-results/ci-logs
mkdir -p "$logs"
forward=
role_created=
cleanup() {
  [ -n "$forward" ] && kill "$forward" 2>/dev/null
  admin -c "DROP DATABASE IF EXISTS $database WITH (FORCE)" || true
  [ -n "$role_created" ] && { admin -c "DROP ROLE IF EXISTS varneeth" || true; }
}

admin -c "DROP DATABASE IF EXISTS $database WITH (FORCE)" -c "CREATE DATABASE $database" || exit 1
trap cleanup EXIT
# codex-migration-regression connects to port 56483 as "varneeth"; give it that on this server.
if [ -z "$(admin -c "SELECT 1 FROM pg_roles WHERE rolname = 'varneeth'")" ]; then
  admin -c "CREATE ROLE varneeth LOGIN SUPERUSER PASSWORD 'postgres'" || exit 1
  role_created=1
fi
node -e '
  const net = require("node:net")
  net.createServer(client => {
    const server = net.connect(55432, "127.0.0.1")
    client.pipe(server).pipe(client)
    client.on("error", () => server.destroy()); server.on("error", () => client.destroy())
  }).listen(56483, "127.0.0.1")' &
forward=$!
for _ in $(seq 1 20); do psql -h 127.0.0.1 -p 56483 -U varneeth -d postgres -XqAt -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 0.25; done
kill -0 "$forward" 2>/dev/null || { echo "Port 56483 is already in use." >&2; exit 1; }

failed=()
# run <suite> <flag> <database url>
run() {
  local log="$logs/$1.log"
  echo "== $1"
  env "$2=true" DATABASE_URL="$3" node --test --test-reporter=tap --import tsx "src/$1.integration.test.ts" >"$log" 2>&1
  local status=$?
  grep -E '^# (pass|fail|skipped) ' "$log"
  if [ $status -ne 0 ] || ! grep -q '^# skipped 0$' "$log" || ! grep -qE '^# pass [1-9]' "$log"; then
    grep -v '"level"' "$log" | grep -E '^ *not ok|error:' | head -20
    failed+=("$1")
  fi
}
run money-workflow-preflight OORO_DELIVERY_TESTS "postgresql://postgres:postgres@127.0.0.1:55432/$database"
run codex-migration-regression OORO_CODEX_FINANCE_TESTS "postgresql://varneeth:postgres@127.0.0.1:56483/codex_finance_ooro_test"
run backup-restore OORO_BACKUP_TESTS "postgresql://postgres:postgres@127.0.0.1:55432/$database"

echo "commit $(git rev-parse HEAD), $(admin -c 'SHOW server_version' | sed 's/^/PostgreSQL /'), $(pg_dump --version)"
if ((${#failed[@]})); then
  printf 'Failed suite: %s (see test-results/ci-logs)\n' "${failed[@]}" >&2
  exit 1
fi
