# Driver, screen and SMB backend

This increment extends the existing Fastify service and website routes. The Screen Player now supports the online radius image contract. See [local screen acceptance](device/RADIUS_ACCEPTANCE.md) for client and hardware limits. No live rollout or funds transfer is part of this setup.

## Setup

Use the same PostgreSQL database for the website and Main API. Back up the destination and review pending migrations before deployment. From the repository root with dependencies installed and DATABASE_URL exported, run

```sh
pnpm --filter @ooro/api exec prisma migrate deploy
pnpm --filter @ooro/api build
pnpm --filter @ooro/api start
```

Use migrations even on an empty database. Prisma db push alone omits partial unique indexes and the trigger that invalidates grants on device credential or vehicle changes.

| Service | Environment |
| --- | --- |
| Main API | DATABASE_URL, NODE_ENV=production, JWT_SECRET (32+ characters), DEV_MOCK_OTP_ENABLED=false, EMAIL_PROVIDER_API_KEY, EMAIL_FROM, ADMIN_WEB_BASE_URL (HTTPS), CORS_ORIGINS |
| Phone OTP using the webhook option | OTP_PROVIDER=webhook, OORO_OTP_DELIVERY_URL (HTTPS), OORO_OTP_DELIVERY_TOKEN. Disable phone sign-in with DRIVER_AUTH_PHONE_ENABLED=false if unused |
| Private documents | DOCUMENT_STORAGE_MODE=s3, DOCUMENT_STORAGE_KEY (32+ characters), DOCUMENT_STORAGE_BUCKET, DOCUMENT_STORAGE_ACCESS_KEY_ID, DOCUMENT_STORAGE_SECRET_ACCESS_KEY, DOCUMENT_STORAGE_REGION, DOCUMENT_STORAGE_ENDPOINT for custom storage, DOCUMENT_SCAN_MODE=remote, DOCUMENT_SCANNER_HOST, DOCUMENT_SCANNER_PORT |
| Next.js | DATABASE_URL, OORO_BACKEND_API_URL, OORO_SESSION_SECRET (32+ characters), R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, PUBLIC_ASSET_BASE_URL (HTTPS media origin) |
| SMB only | OORO_RADIUS_POLICY, RAZORPAY_MODE, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET. Start in test mode. The example in apps/api/.env.example uses synthetic policy values |
| DeviceOS | Follow apps/deviceos-api/.env.example for the separate service |

Leave OORO_RADIUS_POLICY unset until commercial approval. Configure only payment.captured at the Main API POST /api/v1/webhooks/radius. Preserve the raw JSON bytes and X-Razorpay-Signature. Existing retired payment URLs remain closed. Reconcile any captured payment rejected due to lost eligibility with finance. No automatic refund or settlement integration is included.

## Client contracts

Requests use JSON, UUIDs and ISO 8601 timestamps with UTC offsets. Monetary ledger and balance values are decimal strings in INR paise. Check HTTP status and the data/error/requestId envelope. Use fresh credentials on 401. On 403 or 409 refresh the assignment or eligibility before continuing. Retry transient failures with backoff and the original event IDs. Device and driver endpoints use their respective bearer credentials. Website SMB and admin routes have same-origin Next.js proxies using the existing session cookies. Browser POST requests must send the matching Origin.

### Driver and operations

1. Complete existing driver review and screen pairing. An operations writer posts driverId, vehicleId, displayId and grant to /api/admin/v1/access. Repeat for each approved driver. Revocation closes that driver's shift and cancels open manual rides.
2. GET /api/v1/driver/access returns eligible assignments and the current activeShiftId. POST /api/v1/driver/switch with accessId and expectedShiftId (null if vacant). Use offDuty=true to end the current driver's shift. Switching during an unfinished ride cancels it. The display stays paired across shifts.
3. POST /api/v1/driver/rides with requestId, shiftId, provider and startedAt. Manual rides are unverified and cannot generate automatic earnings. PATCH /api/driver/permissions records LOCATION and DATA_PROCESSING grants. POST /api/v1/driver/sync with rideId, points and optional completedAt. Send up to 500 points containing sampleId, occurredAt, latitude, longitude and accuracy. Results follow input order. Remove only accepted points. Empty points can stop a ride without GPS. Use trackingAllowed to detect missing grants. Sync before ending the shift.
4. GET /api/admin/v1/shifts?displayId=UUID provides recent history, heartbeat connectivity and separate phone and screen fixes. The provisional stale threshold is 30 seconds. Absence of a fix conveys no evidence about driver conduct.
5. Only tag calibrated devices with one dim-floor-N tag where N is the measured safe minimum percentage from 1 to 99. POST /api/v1/driver/dim with shiftId queues a two-minute preset with a five-minute cooldown. GET /api/v1/driver/requests returns command states and passenger requests. Players must enforce the safe floor, safety overrides, expiry and schedule restoration. Report actual support through /api/device/commands/:commandId/ack.

### Screens and passenger actions

- Continue using the standard manifest, heartbeat, commands and proof-of-play routes. POST /api/playback/events returns an ordered result for each event. Clear ACCEPTED and DUPLICATE only. INVALID and CONFLICT need correction. Telemetry alone never debits funds.
- POST /api/v1/device/passenger with action LOST_ITEM, ISSUE or DIM_REQUEST. Deliver the one-use token privately via QR, preferably in a URL fragment. POST /api/v1/passenger with token and, for a case, description and contact. Case tokens last 24 hours and retain the issuing shift. Dim tokens last two minutes and only notify the active driver. GET /api/admin/v1/passenger lists open cases for operations. POST id and status ACKNOWLEDGED or RESOLVED to update one.
- A super administrator can POST /api/admin/v1/location-grants with action ISSUE, partner, shiftId, ttlMinutes (1–1440) and explicitly approved fields from latitude, longitude, accuracyMeters, occurredAt, receivedAt. Deliver the returned bearer secret once through a secure channel. GET /api/v1/partner/location returns only those screen fields from fresh post-grant data or null, at most once per five seconds. The grant stops at shift end. Revoke with action REVOKE and id. Do not issue until field access is approved.

### Local business and wallet

1. Verified Brand members POST business to /api/v1/smb/application and GET the same route for status. GET /api/admin/v1/radius lists recent applications and bookings. Reviewers with campaign approval rights POST kind business, id equal to the account ID and status APPROVED, SUSPENDED or REJECTED. Suspension pauses live campaigns and restoring access does not automatically restart them.
2. GET /api/v1/smb/wallet shows available funds less active holds, ledger and policy. POST /api/v1/smb/recharge with requestId and integer rupees. Use the returned orderId and keyId for checkout. Only a signed matching capture credits the account. Reuse requestId for retries.
3. Use the existing /api/creative-submissions upload and admin approval flow. POST /api/v1/smb/bookings with requestId, creativeId, latitude, longitude, radiusMeters, startsAt, endsAt and budgetPaise. The entire circle must fit within the approved area. GET the same URL for status. Review with kind booking, id and status LIVE, PAUSED or REJECTED at the admin radius route.
4. Only tag compatible screens radius-v1. Use a spare RADIUS_FILL slot after fulfilling standard contracts. POST /api/v1/device/radius/permit with requestId and gps containing source GNSS, occurredAt, latitude, longitude and accuracyMeters. The configured overlap rule selects the oldest or least recently served eligible funded booking. Only an otherwise empty fullscreen manifest is supported. A permit holds one play against wallet and booking until expiry. A retry must never start a second play. Verify checksum, recheck position continuously and stop if the accuracy circle touches the boundary, connectivity or trusted time is lost, or the permit expires. Fall back to the regular playlist on any error or fallback=true.
5. POST /api/v1/device/radius/proof with permitId, eventId, creativeId, checksum, completedAt, durationMs, zone RADIUS_FILL and a fresh gps object. The provisional trigger is one full play received before expiry, with 15 seconds of grace capped by campaign end. A serializable transaction writes proof, debit and campaign spend together. GET /api/v1/smb/report?bookingId=UUID returns up to 100 billed plays. Pass the last id as cursor. These are device reports, never audience counts.

## Verification and launch limits

Use a fresh disposable database named ooro_test with migrations applied. From apps/api run
```sh
OORO_DELIVERY_TESTS=true node --test --import tsx src/delivery.integration.test.ts
```
The test uses synthetic accounts, local signed callbacks, mocked provider order creation and simulated clients. It leaves test data in the disposable database. Never point it at shared data.

Before launch, approve the rates, service area, scheduling priority, location thresholds, retention, operator access and emergency procedures. Verify actual Android permissions, offline queues, physical brightness, GPS hardware, signed updates, provider sandbox settlement and recovery. The server cannot independently attest to screen pixels or GPS authenticity. Standard self-service payments, finance adjustments and refunds, automated payout reconciliation, licensed widget feeds, rewards and polling, partner campaign APIs, MFA rollout and distribution of the new Android functionality require separate work.
