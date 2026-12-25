# Product and engineering scope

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
- **Core:** drafts, review, funding state, screen assignment, eligibility.
- **Rules:** activation needs `ACTIVE` state, approval, recognized funding, approved verified asset, assignment and a capable player. Nothing is auto-activated. Advertiser date scheduling is retired.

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
- **Planned:** temporary dimming.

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
- **Limitations:** live Coolify, Cloudflare, backup restore and alerting are unverified. The development dependency audit reports moderate advisories; production dependencies audit clean at the last run.
- **Remaining:** verify staging end to end before any production release.
