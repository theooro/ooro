# OORO Driver Sprint 7 — ADB Acceptance Evidence

## Executed device checks

ADB path: `/home/varneeth/Android/Sdk/platform-tools/adb`

Authorized device observed:

```text
16301675CN011643  physical  TECNO KN3  Android 15 / API 35
```

The debug APK was installed with `adb install -r -t`; application data was not cleared. `com.ooro.driver/.MainActivity` launched with `Status: ok` and `LaunchState: COLD`.

The emulator AVD inventory contains `Pixel_8a_API_36`. The Sprint 7 instrumentation run was executed through the ADB harness on the authorized physical device, with the two existing safe UI tests:

```text
tests=2 failures=0 errors=0 skipped=0
phoneVerificationNavigatesToOtp PASS
loginScreenIsAccessible PASS
```

These tests do not establish full onboarding, duty, location, notification-listener, or live-provider compatibility.

## Harness

The following scripts are executable and accept an optional serial:

- `scripts/driver/adb-detect.sh`
- `scripts/driver/adb-install.sh`
- `scripts/driver/adb-launch.sh`
- `scripts/driver/adb-test.sh`
- `scripts/driver/adb-diagnostics.sh`
- `scripts/driver/adb-pilot-check.sh`

The pilot check emits machine-readable JSON. Diagnostics exclude raw location provider history and filter crash/ANR logs to the OORO package.

## Observed runtime state

- Version: `0.1.0`, target API 35.
- Main activity: resumed successfully.
- No OORO crash or ANR was found in the filtered log capture.
- Location and notification permissions were denied on the phone at inspection time.
- Notification listener was not enabled; no listener compatibility claim is made.
- No duty foreground service was active because no approved driver session was used.

## Staging status

A non-mock `staging` build type now exists with package suffix `.staging`, HTTPS-only network policy, and no debug simulation. It requires `-PdriverStagingApiUrl=https://...` or `OORO_DRIVER_STAGING_API_URL`; `assembleStaging` fails closed when the value is absent. No staging URL or signing credentials were present, so no staging APK was built or installed.

