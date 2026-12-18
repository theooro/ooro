# OORO Driver Sprint 6 — Staging and Pilot Runbook

This runbook is for an isolated staging environment and one explicitly authorized driver. It does not authorize production deployment.

## Staging configuration gate

The API must use a disposable PostgreSQL database and a private, test-only S3-compatible bucket. Configure these values only in the staging secret store:

```text
DATABASE_URL=<staging-only-postgresql-url>
DOCUMENT_STORAGE_MODE=s3
DOCUMENT_STORAGE_BUCKET=<private-staging-bucket>
DOCUMENT_STORAGE_REGION=auto
DOCUMENT_STORAGE_ENDPOINT=<r2-or-s3-endpoint>
DOCUMENT_STORAGE_ACCESS_KEY_ID=<bucket-scoped-test-key>
DOCUMENT_STORAGE_SECRET_ACCESS_KEY=<bucket-scoped-test-secret>
DOCUMENT_STORAGE_KEY=<random-secret-at-least-32-characters>
DOCUMENT_SCAN_MODE=remote
DOCUMENT_STORAGE_UPLOAD_TTL_SECONDS=600
DOCUMENT_STORAGE_READ_TTL_SECONDS=120
```

The bucket must have public access disabled, server-side encryption enabled, and a lifecycle rule for abandoned upload objects. The access key must be restricted to the staging bucket and required object operations only. Never put these values in the Android app or repository.

Acceptance evidence must include: private unauthenticated object access denied, signed upload expiry, checksum mismatch rejection, MIME/size rejection, signed read expiry, rejected-upload deletion, abandoned-upload cleanup, and audit-log entries without document contents or secrets.

Production startup intentionally fails closed unless private storage, a non-development storage key, and remote malware scanning are configured.

## Authorized manual verification workflow

When an approved provider is unavailable, an authorized reviewer may use the existing admin decision endpoints only in the pilot staging environment:

1. Reviewer authenticates with an `ADMIN`, `SUPER_ADMIN`, `OPERATIONS`, or `FINANCE` account appropriate to the decision.
2. Reviewer opens the driver review projection and accesses a document only through its short-lived signed URL.
3. Reviewer records the decision, timestamp, reason, and evidence reference in the admin audit trail. Full Aadhaar and bank values are not copied into notes.
4. `VERIFIED` means manually verified when no provider result exists; it must not be represented as provider verified.
5. Bank beneficiary approval remains separate from KYC approval.
6. A rejected document must include a driver-safe correction reason and the driver must resubmit a new upload.

The first pilot requires two-person review for identity and bank approval, with the second reviewer recorded by the normal audit system. No mock approval flag may be enabled in production.

## Physical acceptance checklist

Use an authorized Android phone and a disposable staging driver account. Do not clear unrelated device data.

- Install the signed staging APK without uninstalling a prior staging build.
- Authenticate with the pilot OTP account.
- Save and restore profile, photograph, identity, licence, vehicle and bank steps.
- Review and accept the current agreement version; confirm version/hash evidence in admin.
- Submit the application and confirm status polling.
- Reject one test document, verify the reason appears in the app, then replace and resubmit it.
- Approve all required documents, vehicle, beneficiary, agreement and screen assignment in admin.
- Confirm activation eligibility is server-approved before starting duty.
- Start duty, verify the persistent foreground notification, location diagnostics and active session.
- End duty from the app and the notification action; verify location updates stop.
- Revoke notification access and location permission; verify diagnostics fail closed and no collection continues.
- Disable network, buffer a bounded location/event queue, restore network, and verify acknowledgement.
- Force-stop/restart the app and confirm it reconciles duty state without silently starting a service.
- Suspend the driver in admin and verify new duty and ingestion requests are rejected.
- Use synthetic Uber/Ola/Rapido fixtures only unless a real provider account and explicit authorization are available.

Record device model, Android version, app version, provider app versions, permission transitions, network interruptions, battery observations, request IDs and redacted screenshots. Emulator results are not physical-device evidence.

## Current release gates

- Software checks: API, TypeScript, Prisma, Driver Android unit/lint/build, and Screen Player mock regression.
- Emulator checks: two onboarding instrumentation tests executed on `Pixel_8a_API_36`.
- Blocked external checks: private S3/R2 credentials and live malware scanner, approved identity/bank providers, authorized live Uber/Ola/Rapido compatibility, physical Android acceptance, Play policy/legal review, and retention/offboarding sign-off.

