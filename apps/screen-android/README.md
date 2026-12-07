# OORO Screen Player

Native Kotlin/Compose Android player for managed advertising screens. It lives in the OORO monorepo but is built independently with Gradle.

## Build

```bash
cd apps/screen-android
./gradlew test
./gradlew lint
./gradlew assembleDebug
```

Debug builds require an explicit backend URL unless mock mode is explicitly enabled. For a physical device connected over USB, use ADB reverse and `127.0.0.1:8080`: `adb reverse tcp:8080 tcp:8080`, then `./gradlew assembleDebug -PuseMockBackend=false -PdeviceApiBaseUrl=http://127.0.0.1:8080`. Mock mode is opt-in only with `-PuseMockBackend=true` and is not valid for physical acceptance testing. If technician repair access is needed in a development build, provide it explicitly with `-PrepairAccessCode=...` or `OORO_REPAIR_ACCESS_CODE=...`; no repair code is built in. Production builds must use HTTPS.

For an APK pointed at the authoritative staging API, build with the real backend explicitly enabled:

```bash
./gradlew :app:assembleDebug \
  -PuseMockBackend=false \
  -PdeviceApiBaseUrl=https://api-staging.theooro.com
```

The Gradle configuration intentionally requires an explicit API URL; it does not silently default physical/debug builds to staging or mock mode.

## Behavior

The device UUID and encrypted device token are persisted. Pairing stores the device session, manifests are activated only after required assets are cached, and the last valid manifest remains available during network loss. Images and videos are rendered from the local creative cache through Media3 for video playback. Fine/coarse location permission is requested for telemetry only; denying it does not block pairing or playback. While the player is active, heartbeats are sent about every 15 seconds when moving and 90 seconds when stationary; location fixes are requested at a 10-second/75-meter provider interval. No background-location permission is requested.

The manifest refreshes every three minutes while Android reports validated internet. Map rendering uses MapLibre with a provider-neutral style URL configured at build time through `-PmapStyleUrl=https://...` or `OORO_MAP_STYLE_URL`. Configure a production tile provider whose license and usage limits cover the deployment. The player does not use the public OpenStreetMap tile endpoint as a production service; without a configured HTTPS style, the map zone shows a non-blocking unavailable message and advertising playback continues.

Offline playback requires the active screen identity, a previously authenticated manifest, a locally checksum-verified asset, and an explicit API `deliveryQuota.unlimited=true` grant. That grant permits cached creatives to keep looping through process restart and cold reboot without local per-play reservations. After a reboot invalidates the monotonic trusted-time lease, campaign date eligibility is frozen at the manifest's authenticated `generatedAt` instant; the client does not invent a trusted current timestamp. Proofs produced without a live authenticated time anchor are tagged `timingVerified=false` and remain non-billable (`UNVERIFIED_TIME`) on the API until reconciled. The current server manifest remains authoritative for campaign state, dates, assignments, approvals, funding, and creative order as soon as validated connectivity returns. Bounded exhausted grants do not receive offline looping. Campaign start and end calendar dates are inclusive in Asia/Kolkata; the API represents that as a UTC start-inclusive, next-midnight-exclusive window. Proof rows remain queued locally until the API acknowledges their stable event IDs. Confirmed unpair invalidates the screen-bound offline grant while retaining cached files and queued proof history.

## Kiosk and boot

`BootReceiver` starts paired devices after boot and package replacement. Without Device Owner, the player uses immersive fullscreen only. When provisioned as Device Owner, the app configures Lock Task and starts it from the display activity. Provision managed test hardware after a factory reset with:

```bash
adb shell dpm set-device-owner com.ooro.screenplayer/.kiosk.OoroDeviceAdminReceiver
```

OEM support varies. The HOME intent is declared; use the system HOME chooser, MDM, or OEM image provisioning where the platform does not expose a supported role API. See [`docs/DEVICE_PROVISIONING.md`](../../docs/DEVICE_PROVISIONING.md).

## Contract and troubleshooting

The canonical device endpoints and payloads are documented in [`docs/API_CONTRACT.md`](../../docs/API_CONTRACT.md) and [`docs/api/device-api.yaml`](../../docs/api/device-api.yaml). No Firebase, Play Services, camera, microphone, or storage permission is required. If a debug device cannot pair, confirm the configured API host is reachable from it or use mock mode.
# Startup and video visibility

The Media3 video surface stays covered by the existing OORO placeholder until
`AnalyticsListener.onRenderedFirstFrame` confirms that a frame reached the
surface. Proof-of-play starts at that render callback; `isPlaying`, decoder
initialization, and video-size callbacks alone do not establish visible
playback. Still images are covered by the OORO placeholder until Compose draws
the decoded image; their proof starts after that draw. The first visible frame
after Activity resume, whether an image draw or Media3 callback, is measured
against a 5-second threshold and logged with manifest and creative identity.
Later scheduled creatives do not reset the startup measurement. This threshold
follows the Allwinner reboot captures, where the screen was black at +2s and
showed assigned content by +5s. The Media3 player also reports a slow video
frame when it takes 5 seconds from prepare; this per-player warning is separate
from the Activity-resume startup measurement.

Cached startup restores and checks the first scheduled eligible cached asset
before publishing the player. It then verifies the remaining manifest assets
asynchronously, so hashing every playlist item or refreshing the staging API
does not hold a valid cached creative behind the OORO placeholder. Manifest
validity, schedule eligibility, checksum verification, sponsor authorization,
and proof attribution still apply.

`validUntil` is the server-issued manifest refresh lease: new network responses
must carry a future lease and expired responses are rejected. An already
accepted Room manifest can continue its main-campaign creatives offline after
that lease expires, while paired-screen identity, verified local checksums,
campaign dates remain governed by the authenticated server grant and the offline policy described above. The lease is never extended on
device. V3 sponsor placement is separate and becomes blank when its lease or
authorization is invalid. A missing manifest, empty approved playlist, missing authenticated
schedule-time authorization, or missing/corrupt assets is
reported as a blocked playback reason rather than an automatic-resume promise.

While the player is active, a paired device checks for a manifest update every
180 seconds only when Android reports both internet and validated network
capabilities. Validated-network recovery also triggers the normal sync path
immediately. These checks do not replace the active cached playlist until the
new manifest and required assets pass the existing validation and activation
steps.
