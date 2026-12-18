# OORO DeviceOS — Sprint 4 Acceptance

Status: **NOT PRODUCTION READY**

This document contains Sprint 4 preparation and blockers. The completed observation-mode v3 → v4 → v5 OTA and private-data preservation evidence remains in [DEVICEOS_SPRINT2_ACCEPTANCE.md](DEVICEOS_SPRINT2_ACCEPTANCE.md) and is not repeated here.

## Completed prerequisite

The TECNO KN3 physical observation-mode acceptance is complete:

- v3 → v4 → v5 OTA: PASS
- Application-private marker preservation: PASS
- Duplicate reconciliation: PASS
- Screen Player unchanged: PASS
- Device Owner unchanged: PASS
- Repeat invocation: **SKIPPED — ALREADY SATISFIED**

The TECNO KN3 must not be downgraded, reinstalled, cleared, rebooted, provisioned, or otherwise modified for Sprint 4 preparation.

## A. Private Cloudflare R2 staging

Current status: **BLOCKED — authorized staging credentials unavailable**.

No R2 credentials or production storage were accessed. No public bucket should be used. The staging bucket must have public access disabled and a token restricted to that bucket and required object operations.

Configuration expected by the existing adapter in `apps/api/src/domain/deviceos-storage.ts`:

```bash
export DEVICEOS_STORAGE_MODE=s3
export DEVICEOS_S3_BUCKET=<private-sprint4-bucket>
export DEVICEOS_S3_REGION=auto
export DEVICEOS_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
export DEVICEOS_S3_ACCESS_KEY_ID=<scoped-r2-access-key>
export DEVICEOS_S3_SECRET_ACCESS_KEY=<scoped-r2-secret>
```

The values must be injected into a disposable staging process only and kept outside Git. Required validation when credentials are supplied:

1. Upload a harmless signed APK through the existing release endpoint.
2. Confirm the object is private and an unsigned object URL is rejected.
3. Request an authorized signed download URL and confirm it expires.
4. Download over HTTPS and compare SHA-256 with the release record.
5. Verify package identity and signing certificate before installation.
6. Interrupt and resume download, confirming the final hash.
7. Delete the object and confirm it is no longer retrievable.

Acceptance requires real R2 responses and redacted evidence. Local filesystem storage does not satisfy this gate.

## B. Production hardware identification

Current status: **NOT TESTED — intended advertising motherboard not connected or identified**.

The only visible hardware is the TECNO KN3, which is not the production-representative advertising motherboard. Before any provisioning authorization, record from the separate company-owned motherboard:

- Manufacturer, model, board/SoC, serial, and display configuration
- Firmware/build fingerprint and Android API level
- A/B or single-slot update behavior
- Available DevicePolicyManager / Android Enterprise provisioning path
- Whether the firmware permits Device Owner provisioning without an account
- PackageInstaller behavior for a Device Owner
- Lock Task support and allowlist behavior
- Boot receiver and kiosk resume behavior
- Network, storage, and power-management constraints

No reset, reboot, provisioning, Device Owner change, or APK installation was performed for this work.

## C. Silent installation readiness

Current status: **PREPARED, NOT TESTED**.

On separately authorized disposable Device Owner hardware only:

1. Provision DeviceOS as Device Owner through the firmware-supported Android Enterprise path.
2. Verify `adb shell dpm list-owners` reports the expected owner.
3. Add only the required Screen Player and DeviceOS packages to the Lock Task allowlist.
4. Deploy a harmless signed test APK through DeviceOS.
5. Confirm no `PENDING_USER_ACTION` prompt occurs for supported owner-managed installation.
6. Update the same package to a higher version and verify data preservation.
7. Record installer receipts, package metadata, health, and recovery behavior.

Do not use privilege bypasses, `appops`, shell installation as a substitute, or production credentials. Firmware restrictions must be recorded as FAIL/BLOCKED.

## D. Kiosk and playback safety

Current status: **PREPARED, NOT TESTED**.

The authorized test guide must verify, on separate disposable hardware:

- Screen Player enters and resumes Lock Task mode after boot.
- Existing campaign playback remains functional during an application update.
- Offline cached creatives remain available without network.
- Pending proof-of-play records survive Agent/app lifecycle events.
- DeviceOS does not interrupt active playback unnecessarily.
- Agent update/restart leaves the device enrolled and reporting health.
- Installation health and playback health are reported as separate signals.
- Recovery from failed download, failed install, Agent restart, and network loss is observable.

No playback or kiosk mutation was performed on the TECNO KN3.

## E. Sprint 4 result

| Gate | Result |
|---|---|
| Prior physical OTA acceptance frozen | PASS |
| Repeat classified as SKIPPED — ALREADY SATISFIED | PASS |
| Private R2 staging | BLOCKED — credentials unavailable |
| Production motherboard identification | NOT TESTED |
| Device Owner silent installation | NOT TESTED |
| Lock Task and playback continuity | NOT TESTED |
| Fleet production readiness | NOT READY |

No production infrastructure, credentials, Android ownership, or device applications were modified. Existing uncommitted work is preserved.
