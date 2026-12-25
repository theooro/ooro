#!/usr/bin/env bash
# Authenticated, read-only smoke test of the admin API, safe to run against production.
#
#   API_URL=https://… [BASE_URL=https://…] ADMIN_EMAIL=… ADMIN_PASSWORD=… ADMIN_MFA_CODE=123456 \
#     scripts/release/admin-smoke.sh
#
# Every request is a GET except sign-in, the second factor and signing out of the
# session this run opened. It creates and changes no campaign, screen, assignment
# or group. Use an ADMIN or SUPER_ADMIN account that has already enrolled MFA, and
# export the variables in a protected shell. Secrets and response bodies stay in
# memory: nothing is written to disk, printed or passed on a command line.
# Set EXPECT_RADIUS=enabled only once the Radius policy has been approved.
set +x
set -euo pipefail

API_URL="${API_URL:?set API_URL}"
API_URL="${API_URL%/}"
EXPECT_RADIUS="${EXPECT_RADIUS:-disabled}"
: "${ADMIN_EMAIL:?set ADMIN_EMAIL}" "${ADMIN_PASSWORD:?set ADMIN_PASSWORD}" "${ADMIN_MFA_CODE:?set ADMIN_MFA_CODE}"
export ADMIN_EMAIL ADMIN_PASSWORD ADMIN_MFA_CODE
if [[ ! "$API_URL" =~ ^(https://|http://(localhost|127\.0\.0\.1)([:/]|$)) ]]; then
  echo 'API_URL must use https (http is allowed for localhost only)' >&2
  exit 2
fi

pass=0
fail=0
token=''
refresh=''
body=''
status=''

ok() { printf 'PASS %s\n' "$1"; pass=$((pass + 1)); }
bad() { printf 'FAIL %-44s %s\n' "$1" "${2:-}"; fail=$((fail + 1)); }

# Sets $status and $body. Arguments go to curl; -q ignores any .curlrc.
fetch() {
  local out
  out="$(curl -q -sS --max-time 20 -w '\n%{http_code}' "$@")" || out=$'\n000'
  status="${out##*$'\n'}"
  body="${out%$'\n'*}"
}
post() { fetch -H 'content-type: application/json' --data-binary @- "$API_URL$1"; }
# The token is read from a pipe so it never appears in the process list.
authed() { fetch -H @<(printf 'authorization: Bearer %s\n' "$token") "$API_URL$1"; }
holds() { printf '%s' "$body" | jq -e "$1" >/dev/null 2>&1; }

# expect <name> <jq condition on the body> ; checks the last request.
expect() {
  if [[ "$status" != 200 ]]; then bad "$1" "status=$status"
  elif ! holds "$2"; then bad "$1" 'unexpected response'
  else ok "$1"
  fi
}

sign_out() {
  [[ -n "$refresh" ]] || return 0
  post /api/auth/logout < <(printf '%s' "$refresh" | jq -Rc '{refreshToken:.}')
  refresh=''
  [[ "$status" == 200 ]] && ok 'signed out' || bad 'signed out' "status=$status"
}
trap sign_out EXIT

if [[ -n "${BASE_URL:-}" ]]; then
  fetch "${BASE_URL%/}/admin/login"
  [[ "$status" == 200 ]] && ok 'website admin login page' || bad 'website admin login page' "status=$status"
fi
fetch "$API_URL/health"
expect 'API liveness' '.data.status == "ok"'
fetch "$API_URL/health/ready"
expect 'API readiness (database)' '.data.readiness == "ready"'

# An encoded admin path must be refused exactly like the plain one.
for path in /api/admin/displays /api/admin/%64isplays /api/%61dmin/audit-log /api/admin/%6Frders; do
  fetch "$API_URL$path"
  [[ "$status" == 401 || "$status" == 403 ]] && ok "unauthenticated $path refused" || bad "unauthenticated $path refused" "status=$status"
done

# Never enrols: an account without MFA fails here.
post /api/auth/admin/login < <(jq -cn '{email:env.ADMIN_EMAIL,password:env.ADMIN_PASSWORD}')
unset ADMIN_PASSWORD
if [[ "$status" == 200 ]] && holds '.data.mfaRequired == true and (.data.enrollmentRequired | not)'; then
  post /api/auth/admin/mfa/verify < <(printf '%s' "$body" | jq -c '{challengeToken:.data.challengeToken,code:env.ADMIN_MFA_CODE}')
fi
unset ADMIN_MFA_CODE
if [[ "$status" != 200 ]] || ! holds '.data.accessToken'; then
  bad 'administrator sign-in with MFA' "status=$status"
  printf '\nSummary: pass=%s fail=%s\n' "$pass" "$fail"
  exit 1
fi
token="$(printf '%s' "$body" | jq -r '.data.accessToken')"
refresh="$(printf '%s' "$body" | jq -r '.data.refreshToken')"
ok 'administrator sign-in with MFA'

authed /api/admin/v1/radius
if [[ "$EXPECT_RADIUS" == enabled ]]; then
  expect 'Radius policy configured' '.data.policy != null'
else
  expect 'Radius policy disabled' '.data | has("policy") and .policy == null'
fi

authed /api/admin/displays/live-map
expect 'live map' '.data | type == "array"'

authed /api/admin/layout-studio
expect 'layout list, live assignment disabled' '(.data.layouts | type == "array") and .data.liveAssignmentEnabled == false'
authed /api/admin/layout-studio/screens
expect 'layout screens, live assignment disabled' '(.data.screens | type == "array") and .data.liveAssignmentEnabled == false'

# The screen list and each screen's live state are what Device Health reads.
authed /api/admin/displays
expect 'device health screen list' '.data | type == "array"'
screen="$(printf '%s' "$body" | jq -r '.data[0].id? // empty' 2>/dev/null || true)"
if [[ "$screen" =~ ^[0-9a-fA-F-]{36}$ ]]; then
  authed "/api/admin/displays/$screen/live-state"
  expect 'device health live state' '.data | has("connectivity") and has("lastHeartbeat")'
else
  printf 'SKIP device health live state: no screens\n'
fi

authed /api/admin/audit-log
expect 'audit log' '.data != null and .error == null'

sign_out
printf '\nSummary: pass=%s fail=%s\n' "$pass" "$fail"
[[ "$fail" -eq 0 ]]
