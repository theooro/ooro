# Android Release Readiness

## Applications

| App | Application ID | Version in audited revision | Release status |
| --- | --- | --- | --- |
| Screen Player | `com.ooro.screenplayer` | `1` / `0.1.0` | BLOCKED: signing and physical acceptance not verified |
| DeviceOS Agent | `com.ooro.deviceagent` | `1` / `0.1.0` | BLOCKED: signing and physical acceptance not verified |

Both projects target/compile SDK 35, require Java 17, use HTTPS for release API URLs, and disable mock/demo pairing in release builds. Screen Player uses Media3 and encrypted credential storage. DeviceOS uses Keystore-backed credentials, checksum/package/version/certificate validation and WorkManager reconciliation.

## Safe build commands

```bash
cd apps/screen-android
OORO_DEVICE_API_URL=https://api-staging.example.invalid ./gradlew test lint assembleRelease

# DeviceOS uses the Screen Player wrapper in this repository:
./gradlew -p ../deviceos-android \
  -PdeviceApiBaseUrl=https://api-staging.example.invalid \
  -PdeviceVersionCode=1 -PdeviceVersionName=0.1.0 \
  testDebugUnitTest assembleRelease
```

Replace the placeholder only with an approved staging HTTPS endpoint. Both `assembleRelease` builds now fail unless the protected environment supplies all four variables below. Keep them in the CI secret store or a local protected environment, never Git:

```bash
export OORO_ANDROID_SIGNING_STORE_FILE=/secure/path/ooro-release.jks
export OORO_ANDROID_SIGNING_KEY_ALIAS=ooro-release
export OORO_ANDROID_SIGNING_STORE_PASSWORD='injected-by-secret-manager'
export OORO_ANDROID_SIGNING_KEY_PASSWORD='injected-by-secret-manager'
```

Use the exact existing signer for any app already installed on a fleet device. Android will reject an in-place update signed with a different certificate; uninstalling to get around that would erase the app's private pairing/cache state and is not an approved migration. This workspace does not contain the production keystore, signing secrets, or a verified signing lineage. Do not build/install a production artifact until the release owner confirms the key matches the deployed app certificate.

The currently attached MBOX device has a debuggable DeviceOS build (`run-as com.ooro.deviceagent` succeeds) and the app is accessible with the development signing setup. Its installed certificate must be recorded and compared against the protected release key before any update. No APK was installed during this audit.

## Approved signer verification and recovery

Do not create a replacement production keystore. Obtain the existing approved signing identity from the release owner through the organization's secret manager, together with the expected SHA-256 certificate digest and any approved key-rotation lineage. Never put private key material in the repository or artifacts.

Before upload or staging, run:

```bash
apksigner verify --verbose --print-certs path/to/release.apk
sha256sum path/to/release.apk
```

On an approved test device, use `adb shell pm path <package.id>` to locate the installed APK, pull its base APK, and run `apksigner verify --print-certs` on that file. Compare package, version, signer certificate digest, and checksum against the release record and operator-approved build. For split packages, inspect the base and all installed splits. Any signer mismatch blocks update-in-place; do not uninstall or clear data to bypass it. The approved signer is still **BLOCKED** until the release owner confirms it matches deployed Screen Player and DeviceOS agent certificates.

Android 10 rollback support is OEM/system-policy dependent. This project does not enable or verify `RollbackManager` for ordinary APKs, so release operators must assume automatic post-commit rollback is unavailable. Before any rollout, retain an approved known-good APK and checksum and prepare a same-signer higher-version recovery release. If a committed package fails health checks, pause the rollout, preserve app data, verify installed signer/version, and stage the recovery release on one capability-verified spare before proceeding.

Before fleet rollout, verify pairing, encrypted credential persistence, heartbeat, GPS policy, manifest caching, checksum validation, Media3 playback, proof-of-play, reconnect, DeviceOS enrollment, command delivery, pending user action, OTA health reporting, rollback and data preservation on approved test devices. The latest read-only MBOX audit found Android 10/API 29, locked bootloader, `green` verified boot, shell UID 2000, and a repeatable `su 0 id` result of UID 0 from the shell. The installed `su` is on a `userdebug`/`test-keys` image; production-signed agent access and OEM support are unverified. `/system/media/boot.mp4` exists (not `/system/boot.mp4`); firmware init and animation-library strings reference it, but retained logs do not prove it was the asset selected at boot. The active animation and safe replacement method remain unverified, so animation changes are not enabled.

