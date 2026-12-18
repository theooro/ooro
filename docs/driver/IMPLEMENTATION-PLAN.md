# OORO Driver implementation plan

Status: discovery complete; implementation not production-ready.

This plan is based on the repository state inspected on 2026-10-27. It is intentionally incremental: each slice must compile, pass its own tests, and preserve Screen Player and DeviceOS behavior before the next slice starts.

## Current reusable foundation

| Area | Existing module | Reuse decision |
| --- | --- | --- |
| API runtime | `apps/api/src/server.ts`, `http.ts`, `config.ts`, `prisma.ts` | Extend the existing Fastify modular monolith and JWT/session credential plane. |
| Driver identity | `User`, `Driver`, OTP routes, `driverFrom()` | Keep one driver identity and add only missing onboarding/audit fields. |
| KYC and agreements | `KycDocument`, `AgreementVersion`, `DriverConsent`, `AuditLog` | Reuse the records; replace direct `storageKey` submission with server-issued upload sessions and restricted storage access. |
| Mobility | `MobilityIntegration`, `MobilityEvent`, `RideCandidate`, `Ride`, `RideEvent` | Reuse server-authoritative ride pipeline and add source/parser metadata needed for diagnostics. |
| Ride verification | `domain/ride-state.ts`, `domain/verification.ts`, `RideVerification` | Keep acceptance/pickup/verification separation; client observations never create payable earnings. |
| Money | `EarningEntry`, `PayoutMethod`, `Payout`, `domain/earnings.ts` | Keep append-only server calculation and idempotent payout requests. |
| Display integration | display pairing, command queue, proof-of-play, DeviceOS APIs | Driver App communicates with the API only; it never connects directly to Screen Player or DeviceOS. |
| Admin auth | `requireRoles()`, existing admin pages and audit logging | Add mobility/KYC/fleet views behind existing canonical admin roles. |
| Android app | `apps/driver-android` | Keep separate from `apps/deviceos-android` and `apps/screen-android`; retain Kotlin/Compose/Room/WorkManager. |

## Important baseline gaps

The current Driver App is a pilot scaffold. In particular:

- The notification listener is declared, but activation is not persisted or enforced, the provider allowlist is not driver-configurable, raw notification fields are not explicitly redacted before normalization, and there is no durable listener reconnection/diagnostics state.
- The adapter implementation is keyword-only and currently maps unknown packages to a generic parser. Production behavior must default to ignored/unknown unless a package and parser version are explicitly approved.
- Room queues have no reliable acknowledgement/delete-or-mark-synced path, so the current `DriverSyncWorker` reads pending rows without uploading or advancing them.
- Onboarding UI advances placeholder forms without submitting profile, KYC, vehicle documents, consents, bank verification, or admin approval state.
- Duty sessions, foreground-service start/stop ownership, adaptive location sampling, permission-revocation handling, and battery safeguards are not implemented end to end.
- There are no admin driver review, consent-history, device-assignment, or mobility-diagnostics screens yet.
- The repository has no Android SDK path in `apps/driver-android/local.properties`; Android tests/lint cannot currently be verified in this workspace.

## Target boundaries

```text
Driver App
  ├─ Auth/onboarding/profile/KYC/consent
  ├─ explicit duty session + visible location foreground service
  ├─ NotificationListenerService (approved packages only)
  ├─ local redaction → provider adapter → normalized event
  ├─ encrypted Room outbox + WorkManager retry
  └─ Driver API client

Fastify API / PostgreSQL
  ├─ driver identity, onboarding, document upload sessions, approval
  ├─ provider capabilities and feature flags
  ├─ idempotent event ingestion and server ride state
  ├─ location correlation and verification
  ├─ ledger/payouts
  └─ admin/fleet operations and audit log

Screen Player / DeviceOS
  └─ unchanged contracts; only existing API-owned pairing, commands, heartbeats, and proof-of-play are consumed
```

## Provider-neutral interfaces

Implement these interfaces before adding provider-specific behavior:

```text
RideProviderAdapter
  providerId
  packageAllowlist
  capabilities
  normalize(NotificationSnapshot): NormalizationResult

RideProviderRegistry
  enabledAdapters(driver, featureFlags)
  adapterFor(packageName)

RideSource
  NOTIFICATION_DERIVED
  DRIVER_CONFIRMED_MANUAL
  UBER_OFFICIAL (future, disabled)
  OLA_OFFICIAL (future, disabled)
  RAPIDO_OFFICIAL (future, disabled)
  OORO_NATIVE (future, disabled)
```

`NormalizationResult` must carry `eventId`, provider, event type, occurred-at, confidence, evidence class (`OBSERVED`, `INFERRED`, `UNKNOWN`), parser version, source package, and a redaction-safe diagnostic code. Notification removal must never produce cancellation.

## Dependency-ordered delivery slices

### PR 1 — contracts, privacy model, and test harness

- Add shared provider/event enums and API schemas.
- Add Android notification snapshot redaction, allowlist, deduplication, and unknown-event handling.
- Add unit tests for normalization, duplicate suppression, source-package rejection, inferred-vs-observed labels, and cancellation-removal behavior.
- Add Android instrumentation test scaffolding for listener activation and service reconnection.
- Add a feature-flag registry with all non-approved official integrations disabled.

Exit: no raw notification text leaves the process; unsupported packages are ignored; existing API tests remain green.

### PR 2 — server ingestion and durable outbox

- Add `MobilityEvent` uniqueness scope and ingestion response with accepted/duplicate/rejected outcomes.
- Add authenticated device/session identity for the Driver App and idempotency scope per driver/device.
- Add Room outbox status, attempts, retry-after, server receipt, and dead-letter diagnostics.
- Implement WorkManager upload/ack flow with bounded backoff and permission/service-state telemetry that excludes sensitive content.

Exit: offline events survive process death and restart; replay is idempotent; server never trusts client amounts or verification states.

### PR 3 — onboarding and restricted document storage

- Add document type/version/status model for Aadhaar-compatible identity proof, PAN, driving licence, RC, insurance/permit where applicable, and bank verification.
- Add upload-session endpoints backed by encrypted private object storage; clients submit references, not arbitrary storage keys.
- Add immutable agreement version/content hash and granular consent records for notification, location, activity, service notifications, and document processing.
- Add admin approval transitions with audit records and restricted document access.

Exit: a driver cannot activate duty or request payout until required KYC, agreement, and approval gates pass.

### PR 4 — duty sessions and location lifecycle

- Add `DutySession`, `DriverDevice`, `LocationPolicy`, and location outbox migrations.
- Implement explicit start/stop duty UX, visible foreground service, scoped permission checks, service restart/revocation recovery, adaptive sampling, offline buffering, and battery limits.
- Correlate location only to active duty/ride verification windows; do not collect advertising analytics continuously.

Exit: permission revocation fails closed, foreground-service state is visible, and location collection is bounded by driver intent and policy.

### PR 5 — server verification and display safety

- Complete candidate matching, legal state transitions, cancellation conflict handling, GPS continuity, display evidence, and manual-review reasons.
- Keep `RIDE_ACCEPTED`/`TO_PICKUP` display sleeping and non-payable.
- Make earnings depend only on server-validated proof and verified ad seconds.

Exit: automated tests cover every accepted/rejected transition and no client event can directly create a payable ledger entry.

### PR 6 — admin/fleet operations

- Add driver registration/KYC review, vehicle document review, agreement/consent history, device assignment, event diagnostics, ride verification queue, wallet, payout history, and fleet operations pages.
- Apply least-privilege role checks and redact identity numbers, bank secrets, raw notification content, and precise driver location outside approved workflows.

Exit: every admin mutation is audited; support staff can diagnose without unrestricted document or location access.

### PR 7 — readiness and controlled pilot

- Run real-device tests with authorized driver accounts and approved notification sources.
- Validate parser behavior across supported app versions and record evidence; do not claim compatibility from simulated notifications.
- Complete privacy/security threat model, Play policy review, data-retention review, incident/runbook review, and rollback rehearsal.

Exit: pilot release only, with explicit supported device/provider matrix and unresolved limitations documented.

## Proposed API additions

```text
POST   /api/driver/devices
GET    /api/driver/devices
POST   /api/driver/duty-sessions
POST   /api/driver/duty-sessions/:id/stop
GET    /api/driver/permissions
PATCH  /api/driver/permissions
GET    /api/driver/providers
PATCH  /api/driver/providers/:provider
POST   /api/driver/notification-events:batch
POST   /api/driver/location-events:batch
POST   /api/driver/documents/upload-session
POST   /api/driver/documents/:id/complete
GET    /api/driver/onboarding
POST   /api/driver/onboarding/submit
GET    /api/admin/drivers/:driverId/review
POST   /api/admin/drivers/:driverId/kyc/:documentId/decision
POST   /api/admin/drivers/:driverId/approval
GET    /api/admin/drivers/:driverId/consents
GET    /api/admin/drivers/:driverId/mobility-diagnostics
POST   /api/admin/drivers/:driverId/devices/:deviceId/revoke
```

Existing endpoints remain backward compatible. New endpoints must use Zod validation, canonical auth, request IDs, idempotency keys where mutations can be retried, and safe response projections.

## Proposed migration groups

1. `driver_device`, `duty_session`, `driver_permission_grant`.
2. `kyc_document_revision`, `document_upload_session`, `document_access_audit`.
3. `mobility_event` diagnostic fields, `mobility_event_delivery`, and provider feature flags.
4. `driver_approval`, `agreement_content_hash`, and consent revocation metadata.
5. `ride_candidate`/`ride_event` indexes and uniqueness needed for replay-safe ingestion.

Migrations must be additive and backward compatible. Apply them through Prisma migrations only; never reset production data or use destructive migration shortcuts.

## Quality and release gates

Required before pilot:

- API unit/integration tests for normalization, deduplication, idempotent replay, permissions, document authorization, onboarding gates, ride transitions, and ledger invariants.
- Android unit tests for each provider adapter, redaction, allowlist, event evidence classification, and offline queue.
- Android instrumentation tests for notification listener enable/disable, process restart, service reconnection, location permission revocation, foreground notification visibility, and WorkManager retry.
- Multi-provider simulated notifications are test fixtures only; they do not establish live compatibility.
- Real-device acceptance with authorized accounts, documented app versions, battery observations, network loss/recovery, and notification settings changes.
- Security/privacy review covering document storage, access logs, token handling, notification data minimization, precise location retention, and admin least privilege.
- Google Play policy review for NotificationListenerService, foreground location, background behavior, disclosures, and data safety declarations.
- Regression validation for Screen Player and DeviceOS: existing API tests, Android builds/tests, pairing, heartbeat, manifest, command delivery, APK release, and proof-of-play flows.

## Explicit release blockers

- Android SDK/toolchain is not configured in the current workspace, so Driver Android build/lint/instrumentation results are pending.
- No approved production document-verification provider, encrypted object-storage production configuration, or bank-account verification provider has been identified.
- No live authorized provider notification compatibility evidence exists.
- Official Uber/Ola/Rapido APIs are intentionally not implemented or enabled.
- Play policy/privacy review and retention decisions are pending.
- Current uncommitted DeviceOS/schema changes are user-owned and must be reviewed separately; this plan does not modify or reset them.

## Validation commands

```bash
pnpm test
pnpm --filter @ooro/api build
cd apps/driver-android && ./gradlew test lint assembleDebug
cd apps/deviceos-android && ./gradlew test lint assembleDebug
cd apps/screen-android && ./gradlew test lint assembleDebug
```

The first command currently passes with 87 passing tests and 4 skipped integration tests. Android commands are currently blocked by the missing SDK path in `apps/driver-android/local.properties`.
