# Repository map

## Top level

| Path | Contents |
| --- | --- |
| `app/` | Next.js pages and route handlers |
| `components/` | React components |
| `lib/` | Web-side shared logic |
| `src/` | Search page components (`src/components/seo`), data (`src/data/seo`) and logic (`src/lib/seo`) |
| `content/` | Editorial guide content |
| `public/` | Static assets served as-is |
| `apps/` | API services and Android applications |
| `packages/` | Shared types and manifest fixtures |
| `openapi/` | Partner and device API specifications |
| `tests/` | Browser tests |
| `scripts/` | Operator and development scripts |
| `ops/` | Operational compose files |
| `docs/` | This file, architecture and scope |

## Where things are

Team means engineering area, not a named person.

| System | Path | Responsibility and entry point | Tests | Depends on | Team |
| --- | --- | --- | --- | --- | --- |
| Website | `app/` | Public pages; `app/layout.tsx` | `tests/e2e` | content, SEO | Frontend |
| Homepage | `components/marketing/landing` | `app/page.tsx` | `tests/e2e/homepage.spec.ts` | themes | Frontend |
| UI components | `components/` | Feature folders | `tests/workspaces` | — | Frontend |
| Design system | `app/globals.css`, `tailwind.config.ts` | Tokens and global styles | visual and accessibility specs | Tailwind | Frontend |
| Themes | `components/themes` | `selector.tsx`, `preferences.ts` | `tests/e2e/creative-themes.spec.ts` | — | Frontend |
| Vehicle studio | `components/studio` | `app/studio/page.tsx` | `tests/e2e/vehicle-studio.spec.ts` | `public/studio` | Frontend |
| Brand dashboard | `components/app/dashboard.tsx` | `app/(app)/dashboard/page.tsx` | `tests/workspaces` | campaigns API | Frontend |
| Business dashboard | `components/app/business-overview.tsx` | `components/app/business-campaign-flow.tsx` | `tests/workspaces` | campaigns API | Frontend |
| Agency dashboard | `components/agency` | `app/agency/page.tsx` | `tests/workspaces` | `app/api/agency` | Frontend |
| Fleet dashboard | `components/app/fleet-workspace.tsx` | `app/(app)/fleet/page.tsx`, `lib/fleet/access.ts` | `tests/e2e/fleet-workspace.spec.ts` | `app/api/fleet` | Frontend, Backend |
| Explorer dashboard | `components/app/partner-dashboard.tsx`, `components/app/foundation-pages.tsx` | `app/(app)/dashboard/page.tsx` | `tests/workspaces` | public pages | Frontend |
| Admin dashboard | `components/admin` | `app/admin/(protected)/page.tsx` | `tests/e2e/internal-command-center.spec.ts` | API | Frontend |
| Authentication | `lib/auth`, `apps/api/src/http.ts` | `middleware.ts`, `app/api/auth` | `apps/api/src/admin-auth.integration.test.ts` | PostgreSQL | Backend |
| Signup | `components/auth` | `app/signup` | `tests/e2e/customer-entry.spec.ts` | auth | Frontend |
| Onboarding | `lib/onboarding`, `components/onboarding` | `app/onboarding`, `app/api/onboarding` | `tests/platform/onboarding.spec.ts` | auth | Frontend, Backend |
| Verification | `components/verification`, `components/admin/verification-queue.tsx` | `app/verification`, `app/api/admin/verifications` | `tests/platform/verification-accessibility.spec.ts` | onboarding | Backend |
| Campaigns | `app/api/campaigns`, `lib/campaign-policy.ts` | `apps/api/src/domain/campaign-eligibility.ts` | `apps/api/src/domain/campaign-eligibility.test.ts` | creatives, funding | Backend |
| Creatives | `lib/creative-storage.ts`, `lib/creative-validation.ts` | `app/api/creatives`, `app/api/admin/creatives` | `lib/creative-validation.test.ts` | R2 | Backend |
| Radius | `apps/api/src/radius.ts` | `app/(app)/radius`, `app/admin/(protected)/radius`, `components/app/radius-workspace.tsx` | `apps/api/src/delivery.integration.test.ts` | Razorpay, GPS | Backend, Android |
| Ad balance | `lib/ad-balance.ts` | `app/api/ad-balance` | `tests/workspaces` | radius ledger | Backend |
| Guest orders | `apps/api/src/domain/guest-orders.ts` | `app/api/public/campaign-orders` | `apps/api/src/guest-orders.integration.test.ts` | PostgreSQL | Backend |
| Webhooks | `app/api/webhooks`, `apps/api/src/server.ts` | Razorpay, WhatsApp | `apps/api/src/webhooks-whatsapp.test.ts` | provider secrets | Backend |
| Partner API | `apps/api/src/partner-runtime.ts` | `openapi/partner-v1.yaml` | `apps/api/src/partner-runtime.integration.test.ts` | OAuth | Backend |
| Hiring | `apps/api/src/hiring.ts`, `components/hiring` | `app/hr`, `app/careers` | `apps/api/src/hiring.integration.test.ts` | document storage | Backend |
| PostgreSQL schema | `apps/api/prisma/schema.prisma` | Prisma client | integration tests | — | Backend |
| Migrations | `apps/api/prisma/migrations` | Forward-only history | `apps/api/src/domain/readiness.test.ts` | — | Backend |
| R2 storage | `apps/api/src/asset-routes.ts`, `lib/creative-storage.ts` | S3-compatible adapter | `apps/api/src/asset-storage.integration.test.ts` | R2 | Backend, Infra |
| Driver App | `apps/driver-android` | `MainActivity.kt` under `app/src/main` | `apps/driver-android/app/src/test` | driver API | Android |
| Screen Player | `apps/screen-android` | `MainActivity.kt`, `ScreenViewModel.kt` | `apps/screen-android/app/src/test` | device API | Android |
| DeviceOS agent (not deployed; see Screen Player `manage/`) | `apps/deviceos-android` | `SyncWorker.kt` | `apps/deviceos-android/app/src/test` | DeviceOS API | DeviceOS |
| DeviceOS API | `apps/deviceos-api` | `src/standalone.ts` | `apps/deviceos-api/src` | PostgreSQL, S3 | DeviceOS |
| GPS | Driver duty sampling and pilot-gated native GPS fallback in `apps/driver-android/app/src/main/java/com/ooro/driver/duty/DriverDutyLocationService.kt`; sampling, quality and provider lifecycle in `apps/driver-android/app/src/main/java/com/ooro/driver/location/LocationSamplingPolicy.kt`, `LocationQualityPolicy.kt` and `LocationProviderLifecycle.kt`; screen-reported location in `apps/screen-android/app/src/main/java/com/ooro/screenplayer/location/LocationReporter.kt`; duty assignment validation in `apps/api/src/domain/duty-location-upload.ts`; display validation in `apps/api/src/domain/display-location.ts` | Driver location quality/provider lifecycle and migration tests; API duty and display location tests | permissions, assignment epoch | Android, Backend |
| Device pairing | `apps/api/src/domain/display-pairing-state.ts` | admin Screens pages | `apps/api/src/display-recovery.integration.test.ts` | player | Backend, Android |
| Device provisioning | `apps/screen-android/app/src/main/java/com/ooro/screenplayer/kiosk` | `OoroDeviceAdminReceiver.kt` | `apps/screen-android/app/src/test` | hardware | Hardware |
| OTA updates | `apps/api/src/domain/deviceos-deployment.ts`, `apps/screen-android/app/src/main/java/com/ooro/screenplayer/manage` | admin DeviceOS page | `apps/api/src/deviceos-release.integration.test.ts` | signing | DeviceOS |
| Media playback | `apps/screen-android/app/src/main/java/com/ooro/screenplayer/player` | `Media3CreativePlayer.kt` | `apps/screen-android/app/src/test` | manifest | Android |
| Layout Studio | `apps/api/src/domain/layout-studio.ts`, `components/admin/layout-studio.tsx` | `app/admin/(protected)/layout-studio` | `tests/layout-studio` | player | Backend, Frontend |
| Live layout delivery and brightness | `apps/api/src/live-layout.ts`, `components/admin/layout-delivery-control.tsx`, `apps/screen-android/app/src/main/java/com/ooro/screenplayer/LiveLayout.kt`, `apps/screen-android/app/src/main/java/com/ooro/screenplayer/Brightness.kt` | `apps/api/src/live-layout.ts` | `apps/api/src/live-layout.integration.test.ts` | Layout Studio, Screen Player | Backend, Android |
| Screen OS configuration | `apps/api/src/screen-os.ts`, `apps/api/src/domain/screen-os*.ts`, `apps/api/src/domain/screen-widget-publishing.ts` | `components/admin/screen-os-configuration.tsx` on screen detail; approved snapshots for screens/reviewed groups, technician provisioning and update controls | `apps/api/src/screen-os.integration.test.ts`, `apps/api/src/screen-widget-cohorts.integration.test.ts`, `tests/screen-os` | PostgreSQL, authenticated player | Backend, Frontend |
| Screen capability profiles | `apps/api/src/domain/screen-capabilities.ts` | Campaign publication and live layout assignment validate reported resolution | `apps/api/src/domain/screen-capabilities.test.ts`, campaign publish integration | DeviceOS reports | Backend |
| Passenger support QR | `apps/api/src/domain/passenger-links.ts`, `apps/api/src/assignments.ts` | `app/passenger`, `app/api/passenger`, `components/passenger` | Screen OS integration and browser contracts | approved widgets, optional driver shift | Backend, Frontend |
| Support and safety cases | `apps/api/src/support-cases.ts`, `components/admin/support-cases.tsx` | `app/admin/(protected)/support`; also lists passenger requests | `apps/api/src/support-cases.integration.test.ts` | PostgreSQL | Backend, Frontend |
| Backup and restore | `scripts/backup` | `backup.sh`, `restore-verify.sh`; daily dump, not point-in-time | `apps/api/src/backup-restore.integration.test.ts` | PostgreSQL, GnuPG | Infra |
| Proof of play | `apps/api/src/domain/proof-policy.ts` | `ProofOfPlayRepository.kt` | `apps/api/src/domain/proof-policy.test.ts` | manifest | Backend, Android |
| Analytics | `app/api/analytics`, `components/admin/campaign-analytics.tsx` | `app/(app)/analytics` | — | proofs | Backend |
| Notifications | `apps/api/src/domain/transactional-email.ts`, `apps/api/src/domain/otp-delivery.ts` | Email and OTP | `apps/api/src/domain/otp-delivery.test.ts` | providers | Backend |
| Background work | `apps/api/src/partner-runtime.ts`; Android `SyncWorker.kt` files | Outbox retries, device sync | runtime and unit tests | — | Backend, Android |
| API routes | `apps/api/src/server.ts`, `app/api` | Fastify and Next handlers | `apps/api/src` | — | Backend |
| Shared packages | `packages/shared-types` | Types and manifest fixtures; `packages/api-contracts` is a placeholder | player and API tests | — | All |
| Tests | `tests/`, `apps/api/src` | See `README.md` | — | — | QA |
| Deployment config | `Dockerfile.api`, `Dockerfile.web`, `apps/deviceos-api/Dockerfile`, `nixpacks.toml` | Container builds | — | Coolify | Infra |
| CI/CD | `.github/workflows` | Pull request checks and availability probe | — | — | Infra, QA |
| Environment variables | `.env.example`, `apps/api/.env.example` | Names and placeholders | `apps/api/src/startup-config.test.ts` | — | Infra |
| Individual developer database | `scripts/developer-db` | Synthetic PostgreSQL provisioning, permission audit, rotation/revocation; SSH policy example and read-only staging audit | `scripts/developer-db/manage_test.py` (`pnpm test:developer-db`) | Docker, psql, API migrations | Infra |

## Kinds of files

| Kind | Where | In Git |
| --- | --- | --- |
| Source, tests, migrations | paths above | Yes |
| Runtime data and database records | PostgreSQL | No |
| Media, documents, APK packages | R2 or the configured private store | No |
| Local generated files | `.next`, `node_modules`, `test-results`, Gradle `build` folders | No |
| Deployment secrets | Coolify secret store; local `.env` files | No |
| Release artifacts and signing keys | Approved release storage | No |

Pulse pilot: `apps/api/src/pulse-ingest.ts`, `pulse-routes.ts`, `domain/pulse*.ts`,
`apps/api/prisma/migrations/20261231092000_pulse`; tests in `pulse.integration.test.ts`
and `domain/pulse.test.ts`. The gated admin view is `components/admin/pulse-dashboard.tsx`
at `app/admin/(protected)/pulse`, with browser coverage in `tests/screen-os/pulse-dashboard.spec.ts`.
Link backend: `apps/api/src/link-routes.ts`, `link-runtime.ts`, `domain/link-policy.ts`;
additive `20261231093200_link_backend` and `20261231113300_link_location_lease` migrations plus
`link.integration.test.ts` cover authenticated enrollment, assignment grants, receipts, driver
location provenance/quality checks, short-lived screen leases and bounded diagnostics. Wire protocol:
`apps/api/src/domain/link-protocol.ts`; shared native outbox, receipt verification, peer JWE and
BLE frame authorization: `packages/link-android`, included in both Android apps. Driver legacy queue
quarantine is an additive Room migration in `data/DriverDatabase.kt`.
Screen OS direct HTTPS recovery for the latest short-lived, assignment-bound driver phone fix is in
`apps/screen-android/.../api/DeviceApi.kt` and `ScreenViewModel.kt`; it remains a separate source from
screen-native location and is shown in technician diagnostics only when Link is enabled.
AndroidKeyStore Link identity and ES256 enrollment/challenge proofs are in
`packages/link-android/src/main/kotlin/com/ooro/link/LinkSigningIdentity.kt`; clients still need to
wire these primitives to authenticated config, enrollment and grant endpoints.
Finance reconciliation inventories: `apps/api/scripts/preflight-money-workflow.sql` and
`preflight-cancelled-earnings.sql`; immutable reaccrual and cancellation boundary regressions
live beside their domain modules.

Versioned private KYC quarantine: `apps/api/src/domain/document-guardduty.ts`,
`document-format.ts`, `document-storage.ts`, and `apps/api/src/document-scan-worker.ts`.
The optional GuardDuty worker polls exact S3 versions; configuration and IAM acceptance
are documented in Architecture. Bucket policy example: `ops/private-documents/`.

H616 bench provisioning lives in `scripts/board/h616-provision.py` (audit by default,
`--apply` for allowlisted user-0 changes). Pass `--serial` and a fresh ignored
`--output` directory. It records original package/settings/Home states and writes
`restore.sh`; run that file with `sh` to restore. `h616-monitor.py` collects read-only
health samples; collection alone does not verify playback. Neither tool clears OORO
data, provisions Device Owner, alters firmware, or contacts production services.
