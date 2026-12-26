#!/usr/bin/env bash
# Read-only look at the staging resources in Coolify. Sends only GET requests and
# prints names, states and environment variable NAMES, never values or the token.
# Usage: scripts/release/coolify-staging-check.sh /path/to/coolify.env
set -euo pipefail
config="${1:?usage: coolify-staging-check.sh <coolify.env>}"
set -a; . "$config"; set +a
for name in COOLIFY_URL COOLIFY_API_TOKEN COOLIFY_APP_UUID; do
  [[ -n "${!name:-}" ]] || { echo "missing $name in $config" >&2; exit 2; }
done

# The token goes through a config file on stdin so it never appears in a process list.
get() { printf 'header = "Authorization: Bearer %s"\n' "$COOLIFY_API_TOKEN" | curl -fsS --max-time 30 --config - "${COOLIFY_URL%/}/api/v1/$1"; }

check_app() {
  local label="$1" uuid="$2" required="$3" app envs missing=""
  [[ -n "$uuid" ]] || { echo "$label: no UUID configured"; return; }
  app="$(get "applications/$uuid")" || { echo "$label: not readable"; return 1; }
  jq -r --arg l "$label" '"\($l): \(.name) status=\(.status // "unknown") branch=\(.git_branch // "-") domains=\(.fqdn // "none") auto_deploy=\(if .settings.is_auto_deploy_enabled == null then "check in UI" else (.settings.is_auto_deploy_enabled | tostring) end) health_check=\(if .health_check_enabled == null then "unknown" else (.health_check_enabled | tostring) end)"' <<<"$app"
  envs="$(get "applications/$uuid/envs" | jq -r '.[].key' | sort -u)" || { echo "  environment: not readable"; return 1; }
  for key in $required; do grep -qx "$key" <<<"$envs" || missing+=" $key"; done
  echo "  environment variables: $(grep -c . <<<"$envs")  missing:${missing:- none}"
}

status=0
check_app web "$COOLIFY_APP_UUID" "OORO_SESSION_SECRET NEXT_PUBLIC_API_URL NEXT_PUBLIC_SITE_URL" || status=1
check_app api "${COOLIFY_API_APP_UUID:-}" "NODE_ENV DATABASE_URL JWT_SECRET ADMIN_MFA_ENCRYPTION_KEY CORS_ORIGINS ADMIN_WEB_BASE_URL OORO_PRIMARY_OWNER_USER_ID" || status=1
check_app deviceos "${COOLIFY_DEVICEOS_APP_UUID:-}" "NODE_ENV DATABASE_URL JWT_SECRET" || status=1
if [[ -n "${COOLIFY_DB_UUID:-}" ]]; then
  get "databases/$COOLIFY_DB_UUID" | jq -r '"database: \(.name) status=\(.status // "unknown") public=\(if .is_public == null then "unknown" else (.is_public | tostring) end)"' || status=1
  get "databases/$COOLIFY_DB_UUID/backups" | jq -r '"  scheduled backups: \(if type == "array" then length else "check in UI" end)"' || echo "  backups: check in UI"
fi
exit $status
