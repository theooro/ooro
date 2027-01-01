# Product and engineering scope

Product scope documents are held privately; this file carries the engineering requirements and records what the code does. Scope is expected to change. P0 is the initial live rollout, P1 the next release, P2 later or conditional.

Status values: **IMPLEMENTED** (code present; not a claim of live or hardware verification), **PARTIALLY IMPLEMENTED**, **PLANNED**, **BLOCKED**.

Brand direction: deep black and titanium neutrals with neon yellow as a sparing signal; direct and operational. All essential controls must be keyboard reachable with visible focus, readable contrast, and loading, empty, error and reduced-motion states.

## 1. Website — IMPLEMENTED
- **Purpose and users:** explain OORO and collect enquiries from advertisers, fleets and applicants.
- **Core:** homepage, themes, search and location pages, guides, vehicle studio, estimator, careers, legal pages.
- **Dependencies:** `content/`, `src/data/seo`, R2 or `public/` media.
- **Rules:** never present editorial locations as confirmed inventory; estimates are hypothetical passenger opportunities, not reach or ROI. Minimum planner input is INR 500 and is not a rate card.
- **Limitations:** mobile Lighthouse LCP target of 2.5 s was not met at the last measurement.
- **Remaining:** meet the mobile performance target.

## 2. Client dashboards — PARTIALLY IMPLEMENTED
- **Users:** Brand, Business, Agency, Fleet, Explorer.
- **Core:** campaigns, creatives, coverage, commercial records; agency client views; fleet health and requests.
- **Dependencies:** web authentication, verification, `app/api`.
- **Rules:** verification gates every commercial view; fleet application approval is not fleet membership; Explorer sees public discovery only.
- **Limitations:** agency billing and reporting have no populated summaries; historical ad activity for fleets is unavailable.

## 3. Admin platform — IMPLEMENTED
- **Users:** Super Admin, Admin, Operations, Finance, Support, HR.
- **Core:** verification, campaigns, creatives, screens, DeviceOS, layouts, orders, radius, hiring, audit logs.
- **Rules:** roles enforced server-side; show playback only from device reports; destructive device actions only through the command queue.

## 4. Campaign management — IMPLEMENTED
- **Core:** drafts, review, funding state, screen assignment, eligibility. Staff can create for a verified brand or business; Finance or a Super Admin records an offline payment on the Payments page, after which the advertiser can no longer edit the campaign. A client's files can only be used on that client's campaigns. A sponsored ad cannot go live on a screen without a free sponsored slot. Clients see their booked vehicles, their status and verified plays, without location or driver data. Screens are chosen exactly; an empty selection never means the fleet. Any number of matching screens can be added by a background job that fixes the list when requested.
- **Rules:** activation needs `ACTIVE` state, approval, recognized funding, approved verified asset, assignment and a capable player. Nothing is auto-activated. Delivery runs between inclusive start and end dates (Asia/Kolkata); daily time windows are retired. Clients can edit only before approval.
- **Limitations:** no inventory capacity, reservation or overbooking control; no saved screen groups for campaigns; no invoices or payment gateway; payments are checked against an agreed amount only when staff set one; Operations cannot upload or approve creatives; screen, vehicle, driver and creative lists still load every row; Layout Studio assigns at most 200 screens at a time and lists 500; no heartbeat or location retention; agency campaigns cannot be created by staff.

## 5. Creative management — IMPLEMENTED
- **Users:** verified Brands, approved Agencies, admin reviewers.
- **Core:** upload, validation, review, R2 delivery.
- **Rules:** only verified Brands and verified, approved Agencies may submit; submissions are pending review and not playable.
- **Limitations:** live R2 access is unverified.

## 6. Radius advertising — PARTIALLY IMPLEMENTED (disabled by default)
- **Users:** verified Brands, reviewers, finance.
- **Core:** location booking, approval, prepaid balance, GPS-gated playback, per-play debit.
- **Rules:** fail closed without policy, permit or fix; static approved images only.
- **Blocked on:** eligibility owner, handover policy, region, geofence thresholds, overlap priority, pricing, refunds and retention decisions, plus physical GNSS acceptance.

## 7. Driver App — PARTIALLY IMPLEMENTED
- **Core:** OTP sign-in, onboarding, documents, ride detection, duty location, display pairing.
- **Rules:** no advertising or earnings before verified active ride.
- **Limitations:** debug builds are mock; ride-hailing providers need official authorization; physical and release-signed acceptance not done.

## 8. Screen Player — IMPLEMENTED
- **Core:** pairing and recovery, manifest sync, verified cache, offline playback, proof-of-play, kiosk, layouts.
- **Rules:** offline delivery only within server grants; never widen a lease on the device.
- **Limitations:** hardware performance, thermal behaviour and release signing are not accepted.
- **Brightness:** admin window schedule per screen and driver temporary dim exist, audited from request to device outcome. They change the Android window only; physical panel control, including on H616, is untested. A schedule command expires after 15 minutes if the screen does not collect it. Passenger dim requests are recorded but nothing acts on them. Device group policy is not built.
- **Live layout:** Standard V3 preset only, to at most 200 screens or vehicles per request, off unless `OORO_LIVE_LAYOUTS_ENABLED=true`. Turning the flag off stops new assignments, not delivery of existing ones. Custom layouts and scheduled publication are not built.

## 9. DeviceOS — PARTIALLY IMPLEMENTED
- **Core:** enrollment, telemetry, releases, deployments, commands.
- **Rules:** same-signer updates only; canary before rollout.
- **Limitations:** observation mode (no silent install); the split DeviceOS API is not cut over.
- **Blocked on:** approved signing identity and physical acceptance.

## 10. Hardware integration — PARTIALLY IMPLEMENTED
- **Core:** Android boards, kiosk, GPS, layout profiles.
- **Limitations:** Device Owner, boot behaviour and OEM support vary and are unverified. Screen brightness control and live layout delivery are PARTIALLY IMPLEMENTED: covered by API and unit tests, not accepted on physical hardware. Live layout assignment stays off unless `OORO_LIVE_LAYOUTS_ENABLED=true`.

## 11. Payments and commercial operations — PARTIALLY IMPLEMENTED
- **Core:** payment-free guest requests, historical orders and receipts, Radius recharge, driver earnings and payouts.
- **Rules:** exact money; idempotent writes; legacy Razorpay reconciliation stays until Finance retires it.
- **Blocked:** historical MongoDB reconciliation (no export available).
- **Limitations:** `apps/api/src/domain/inventory-ledger.ts` is a slot-reclaiming helper that nothing calls yet.

## 12. Analytics and reporting — PARTIALLY IMPLEMENTED
- **Core:** proof-of-play views, campaign analytics, QR scans, partner aggregates.
- **Rules:** report validated proof separately from scheduled intent; never expose passenger or cross-tenant data.

## 13. Infrastructure and security — PARTIALLY IMPLEMENTED
- **Core:** CI, container builds, health checks, role enforcement, private storage.
- **Developer access:** isolated local PostgreSQL for the developer with synthetic UI fixtures, explicit read/write allowlist, actual-account permission tests, rotation and revocation. Staging read-only grants, approved remote tunnel/private network, live production denial verification and secure credential delivery remain pending approved infrastructure and identity details; see Architecture.
- **Limitations:** live Coolify, Cloudflare, backup restore and alerting are unverified. The development dependency audit reports moderate advisories; production dependencies audit clean at the last run.
- **Remaining:** verify staging end to end before any production release.

## Requirements that hold across the platform

- Driver App and Screen Player use separate authenticated identities; roles and field access are enforced by the API, deny by default.
- One vehicle can have several authorized drivers, with the active driver explicit. Assignment changes are authorized, audited and keep history. Proximity alone never pairs a vehicle.
- Phone and screen GPS are independent. Each sample carries source, observed and received time, accuracy and freshness. Missing or stale means unknown.
- Playback and money: deduplicate events, debit from validated playback on the server, and stop paid radius delivery when position or funding cannot be established.
- Passenger QR actions are scoped and cannot control hardware directly or expose driver contacts.
- Apps queue offline and clear only after per-record acknowledgement. Status shown to users comes from real backend or device results.
- A rendered screen is not completion. Release needs full journeys on physical devices with real roles.

## Driver App status

`apps/driver-android` is the proposed canonical Driver App. A newer interface exists only as a debug-signed APK whose source is not available; it is not a build input. Checked by reading the code on 25 December 2026; nothing is verified on a physical device.

| Requirement | State | What is missing |
|---|---|---|
| English | Implemented, not verified | |
| Kannada, Telugu, Hindi | Not implemented | Five-string resource files exist, but no screen reads them |
| Onboarding and KYC | Partially implemented | Typical driving days and hours are not collected |
| Vehicle association | Implemented, not verified on a device | Needs an administrator-issued driver code to pair a screen |
| Rental-driver switching | Implemented, not verified on a device | An administrator grants relief drivers access on the screen page |
| Duty sessions and duty location | Implemented, not verified | |
| Ride detection | Partially implemented | Opt-in notification reading only; needs privacy review. No manual start, stop or platform choice |
| Trip capture | Partially implemented | Per-ride capture API is not used by the app |
| Earnings and payouts | Partially implemented | Plan-based pay, Finance verification, manual payouts and reconciliation in OORO Control; no dispute flow, no money transfer; rates and policies await approval |
| Brightness request | Implemented, not verified on a device or panel | Needs a screen shift and a calibrated `dim-floor-N` tag |
| Emergency assistance | Not implemented | No SOS or direct emergency call |
| Road-rage and accident assistance | Not implemented | |
| Breakdown and screen repair | Partially implemented | General support categories only |
| Support tickets | Partially implemented | Creation only; failed submissions retain the draft; no status tracking endpoint |

## Other open gaps

| Requirement | Priority | State | Release note |
|---|---|---|---|
| MFA for admin privilege changes | P0, security | Implemented, not verified on staging | TOTP for every admin role; HR accounts are not covered |
| SF partner view with restricted location fields | P0, security | Blocked by missing requirements | No such role exists, so it exposes nothing. Do not give SF partners an admin account |
| Passenger widgets: polls, scores, music, nearby listings | Per widget | Not confirmed | Needs a widget inventory audit |

Pairing method, launch languages, field permissions, eligibility approval, billing events, location thresholds, emergency response model and data retention still need product decisions.

## Unified Screen OS backend — PARTIALLY IMPLEMENTED

- **Baseline:** private unified APK 0.3.5-rc.10 (version code 21); release signing approval, thermal and physical acceptance gates remain open.
- **Verified on an emulator against this backend:** pairing and enrollment, technician code, widget delivery, passenger links, campaign withdrawal, offline proof reconciliation, and a silent update from a debug-signed install to the rotated production signer through to HEALTHY. None of this is physical-device or staging acceptance.
- **Implemented:** backward-compatible unified management enrollment, per-screen technician provisioning and audited authorization, source-approved snapshot delivery and freshness, twelve-type Web/Admin configuration with atomic reviewed screen-group targeting, passenger support pages, resolution checks, explicit sponsor withdrawal, per-device OTA pause/windows, and interrupted-proof health reporting. Existing command journaling, acknowledgements, release approval, health gates, campaign authorization windows and proof reconciliation are retained.
- **Provider boundary:** no live provider is configured or implied. Content needs source approval and valid timestamps; provider polling and reward/poll transactional rules need separately approved integrations. Source failure never triggers a provider request on the ad manifest path.
- **Verification boundary:** protocol capability is not physical certification. rc.6 does not automatically consume bearer-based management enrollment or upload technician audits. Live staging connectivity, Coolify/Traefik/PostgreSQL/R2 configuration, live APK sync, physical QR scanning, signed OTA on physical hardware and final acceptance must be verified before field release. Production deployment remains prohibited before physical acceptance.

## Pulse and Link continuation (disabled pilots)

Pulse has additive PostgreSQL schema, quality aggregation, authenticated device/duty-bound batch
ingestion, independent consent, durable deduplication and receipts, summary APIs, retention and a
gated admin dashboard. Screen-native batches can retain screen provenance through authenticated BLE
relay and are deduplicated at the same ingestion boundary as direct uploads. Native sampling,
approved privacy wording, PostGIS-enabled acceptance and road trials remain open. Link has
authenticated GATT sessions, signed encrypted location and Pulse messages, origin-scoped durable
queues, backend receipt verification, direct HTTPS recovery and a screen-relayed 20-second location
lease. Android automated tests cover envelope and lease validation; physical two-device failover,
reboot/reconnect recovery and full field acceptance remain open. Both pilots remain disabled.

Commercial policy: cancelled rides receive no completed-ride compensation. Separate cancellation
compensation needs a separately approved policy. Valid advertisements before cancellation count
as delivery; approved duty earnings survive cancellation. Existing incorrect earnings are retained
and flagged for Finance reconciliation. No automatic correction or deletion is authorized.

Credential exposure in deployed versions remains unverified pending release identity and retained
log review. Trusted proxy configuration has source-level spoofing tests; deployed forwarding and
network isolation still require operator evidence. GuardDuty, bundled OCR and Firebase integration
remain incomplete. Pinned nonroot Docker sources have not yet passed image build/runtime acceptance.


The private-document GuardDuty implementation is an OFF-by-default pilot: exact-version quarantine,
bounded PNG/JPEG decoding and clean-version review are implemented, but real AWS/IAM acceptance is
unverified. PDF decoding, on-device OCR and Firebase integration remain incomplete; no cloud OCR or
new telemetry is enabled by this pilot. R2 and current scanners retain their existing scope.
