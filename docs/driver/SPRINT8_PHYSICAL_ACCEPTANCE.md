# OORO Driver Sprint 8 — Physical and Staging Evidence

## Staging discovery

`https://staging.theooro.com` is the staging **web** origin. The 2026-10-27 probes below mistakenly sent API health requests to that web host and are not evidence that the staging API was unavailable:

- `/health`
- `/api/health`
- `/api/health/db`

The authoritative staging API is `https://api-staging.theooro.com`. On 2026-11-12, `/health`, `/api/health`, and `/api/health/db` returned HTTP 200; database readiness returned `database: ok` and TLS verification succeeded. These checks verify public health only, not authenticated driver/device workflows. No valid staging driver or device credentials were available. Production was not used as a substitute.

The Android `staging` build therefore remains fail-closed and requires `-PdriverStagingApiUrl=https://...` or `OORO_DRIVER_STAGING_API_URL`. No staging APK was built or installed.

## Physical device

Device: `16301675CN011643`, TECNO KN3, Android 15/API 35.

Executed without clearing data or changing restricted permissions:

- Driver debug APK install: PASS.
- Driver activity cold launch: PASS.
- Driver instrumentation through ADB: 2 PASS, 0 FAIL, 0 SKIP.
- Fixture APK install and launch: PASS.
- OORO crash/ANR filtered diagnostic: no matching crash or ANR.

The two executed instrumentation tests are login-screen and OTP-navigation tests only. They do not establish onboarding, backend, duty, location, or provider compatibility.

## Notification fixture

`apps/driver-notification-fixture` publishes synthetic notifications using `NotificationManager` under package `com.ooro.driver.notificationfixture`. It never claims an Uber, Ola or Rapido package identity. The Driver App fixture adapter is compiled only when `INTERNAL_NOTIFICATION_FIXTURE=true` in the debug build; staging/release set it to false.

Fixture build: PASS. Physical install/launch: PASS.

Notification delivery: BLOCKED. The phone reported `POST_NOTIFICATIONS` denied for the fixture and OORO was absent from the allowed notification-listener set. No permissions were granted silently, so no received-event PASS is claimed.

## Duty/location acceptance

BLOCKED. The physical phone reported fine/coarse/background location denied, and no authorized staging driver session or verified staging API was available. No foreground location service was started and no location data was collected.

## Storage and provider gates

BLOCKED. No disposable private S3/R2 credentials, remote malware scanner, KYC provider, bank provider, or authorized live mobility-provider accounts were supplied. Production fail-closed guards remain unchanged.

