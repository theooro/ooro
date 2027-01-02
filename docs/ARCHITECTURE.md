# OORO architecture

This describes the code in this repository. Statements about live infrastructure are marked **intended** or **unverified**: nothing here has been checked against a running VPS, Coolify, Cloudflare or R2 account.

## System overview

OORO sells and delivers advertising on passenger screens in vehicles, starting in Bengaluru.

```mermaid
flowchart LR
  Visitor --> Web[Next.js web]
  Client[Client and admin browsers] --> Web
  Web --> API[Fastify API]
  Web --> DB[(PostgreSQL)]
  API --> DB
  Web --> R2[(Cloudflare R2)]
  API --> R2
  Driver[Driver app] --> API
  Player[Screen Player] --> API
  Player --> R2
  Agent[DeviceOS agent] --> API
  Agent -.optional split.-> DOS[DeviceOS API]
  DOS --> DB
  Partner[Partner clients] --> API
  Razorpay --> Web
  Razorpay --> API
```

## Application boundaries

| Application | Path | Role |
| --- | --- | --- |
| Web | `app/`, `components/`, `lib/`, `src/`, `public/` | Public site, client dashboards, admin UI, Next.js route handlers |
| API | `apps/api` | Fastify service; sole owner of the Prisma schema and migrations |
| DeviceOS API | `apps/deviceos-api` | Independently buildable DeviceOS service; same database, never migrates |
| Screen Player | `apps/screen-android` | Kotlin/Compose player and device management (`manage/`); the only app installed on production screens |
| Driver app | `apps/driver-android` | Kotlin/Compose driver companion |
| DeviceOS agent | `apps/deviceos-android` | Earlier separate agent, built and tested only; its work is done by the Screen Player. Do not deploy it |

## Frontend

Next.js App Router with React, Tailwind and route-scoped CSS. Customer routes live in `app/(app)` inside `components/app/customer-shell.tsx`; admin routes live in `app/admin/(protected)` with their own shell. Workspace CSS stays scoped to customer routes. The browser calls Next.js route handlers in `app/api`; those either query PostgreSQL through `lib/web-prisma.ts` or forward to the API with the sealed session (`lib/auth/backend-session.ts`). Production builds require `OORO_BACKEND_API_URL` or `NEXT_PUBLIC_API_URL`.

## Backend

`apps/api/src/server.ts` is a modular monolith; `apps/api/src/standalone.ts` starts it. Business rules live in `apps/api/src/domain`. The web imports several of those domain modules directly, so both enforce the same rules. There is no queue service: webhook retries use a database outbox (`apps/api/src/partner-runtime.ts`). `apps/api/docker-compose.yml` also starts Redis, which current code does not require.

## Data and storage

- PostgreSQL through Prisma (`apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations`) is the only operational database. MongoDB is not a runtime dependency.
- Money on guest orders is `DECIMAL(20,6)`; APIs expose integer paise.
- Creative and campaign media go to Cloudflare R2, uploaded by the **web** runtime (`lib/creative-storage.ts`). PostgreSQL keeps metadata, checksum, object key and delivery URL.
- KYC documents and resumes use a separate private adapter (`apps/api/src/domain/document-storage.ts`). `local` mode is development only.
- DeviceOS APKs use a third set of settings (`apps/api/src/domain/deviceos-storage.ts`).

## Authentication, authorization and tenancy

| Principal | Credential |
| --- | --- |
| Admin | Email and password (Argon2id) plus TOTP, short-lived JWT, rotating database session, login throttling |
| HR | Separate sign-in; an Admin account switched to role `HR` by a Super Admin; no `/api/admin/*` access |
| Web client | Email and password web account; HttpOnly SameSite cookie |
| Driver | Phone OTP (optional email or Google), rotating refresh sessions |
| Screen Player | Device token bound to one display; renewed by the player, see Screen credential renewal |
| DeviceOS agent | Separate device credential from a single-use enrollment code |
| Partner | Environment-bound OAuth client credentials |

**Privileged MFA.** Every administrator role and HR needs TOTP. A password alone yields a five-minute challenge, never a session or an authenticator secret; both APIs reject privileged tokens whose session did not pass a second factor, and any token whose session is revoked or expired. Recovery codes are single use. Secrets are encrypted with `ADMIN_MFA_ENCRYPTION_KEY`.

Actions needing a code from the last ten minutes: administrator accounts and HR access, deleting an applicant, everything under screens and DeviceOS, screen recovery codes, brightness, driver access, radius and location grants, vehicle network changes, driver identity, approval and payout decisions, document cleanup, partner credentials, and layout publication. `apps/api/src/admin-mfa.integration.test.ts` classifies every privileged write, so a new route fails CI until someone decides.

**Account ownership.** Editing, closing, restoring or deleting another account, changing roles or HR access, sending reset links, revoking sessions and resetting MFA are limited to one account: the active Super Admin whose user ID is `OORO_PRIMARY_OWNER_USER_ID` (API runtime). Unset means nobody can do these. Set it before deploying. The owner cannot be deactivated or deleted, and another administrator cannot alter it; if the owner loses their authenticator, use a recovery code or the server CLI. Delete is soft; permanent deletion is refused while any record depends on the account. A new invitation never merges accounts: the owner corrects the conflicting account or invites that account explicitly, and it must then enter its current password. Client web accounts (`WebAccount`) are not managed here.

**Enrolment procedure.** Enrolling needs a one-time code (24 hours) in addition to the password, so a stolen password cannot take over an account.

1. First Super Admin, with server access: `node dist/reset-admin-mfa.js <email>` in `apps/api`. Verify the person first; hand the code over directly, never by email next to anything password related.
2. Everyone else: the signed-in primary owner verifies them, then uses "Reset MFA" (Team access) and passes the code on directly.
3. Check the `ADMIN_MFA_RESET` and `ADMIN_MFA_ENROLLED` audit entries match the people you expected.

**Cutover.** The migration revokes every administrator and HR session. Until they enrol, those accounts cannot sign in, so run step 1 as part of the release.

**Recovery and revocation.** Lost authenticator: sign in with a recovery code, or repeat step 2 (or step 1 if no other Super Admin). Removing someone: suspend the account or use "Revoke sessions"; both take effect on the next request.

Roles are enforced server-side. Browser mutations require a same-origin check (`lib/auth/request-origin.ts`). Tenant isolation is per organization: advertiser queries go through `lib/advertiser-campaign-scope.ts`, fleet access through `lib/fleet/access.ts`, partner queries are scoped to the authenticated partner and environment.

## Dashboards

| Account | Entry | Requirement |
| --- | --- | --- |
| Brand | `/dashboard` | Verified Brand organization |
| Business | `/dashboard` | Verified Business organization; otherwise verification |
| Agency | `/agency` | Verified organization and approved or active agency application |
| Fleet | `/fleet`, `/network/status` | Active OWNER or MANAGER membership of a verified FLEET organization |
| Explorer | `/dashboard` | Public discovery only |

Network application approval and verified fleet membership are separate checks.

## Admin

Fleet-first operations console. It shows the current creative only from device-reported playback, labels stale or offline data unverified, and never presents a schedule as proof of play. Device actions go through the acknowledged command queue.

## Campaigns, creatives and delivery

A manifest includes a campaign only when it is `ACTIVE`, inside its date window, funded (`PAID`, `FUNDED` or `INTERNAL_TEST`), has an approved creative with a checksum-verified asset, is assigned to the display, and the player reports quota support (`apps/api/src/domain/campaign-eligibility.ts`). Only verified Brands and approved Agencies may submit creative files; submissions start in review and are not playable. Advertiser-facing date scheduling is retired; historical schedule rows are kept for audit and nothing is auto-activated.

## Radius advertising

A separate product from scheduled campaigns (`apps/api/src/radius.ts`, `/radius`, `/admin/radius`). It is off unless `OORO_RADIUS_POLICY` is set; leave it unset until commercial and privacy decisions are approved.

- A verified Brand books a location; an authorized reviewer approves it. Only finance roles see wallets.
- Recharge is credited only by a signed `payment.captured` event at `/api/v1/webhooks/radius`.
- The player needs a fresh online permit, fine GPS (mock providers rejected) and the whole accuracy circle inside the area. No offline radius entitlement.
- A debit is requested only after the image is actually drawn in the foreground; retries reuse the same IDs.

## Payments

- **Guest campaign requests are payment-free.** `POST /api/public/campaign-orders` records an order and never calls Razorpay. Checkout verification returns 410.
- **Legacy Razorpay reconciliation stays active** at `POST /api/webhooks/razorpay`. Keep its secret and delivery configured until Finance confirms no outstanding payments, refunds, disputes or delayed webhooks.
- **Radius recharge** has its own endpoints and credentials.

## Device communication, location and offline playback

Players connect outbound only: heartbeat, manifest, verified downloads, atomic activation, playback, queued proof upload. Manifests refresh about every three minutes while the network is validated and carry a 15-minute authorization lease. Offline playback needs the paired identity, a previously authenticated manifest, a locally checksum-verified asset and a server delivery grant. Sponsored (V3) placement goes blank when its authorization lapses. A device cannot receive a pause or revoke while disconnected. Location is telemetry except for radius eligibility.

The Driver App location-engine pilot is disabled by default (`LOCATION_ENGINE_ENABLED=false`) and can be enabled only in the isolated build with `-PooroLocationEnginePilot=true`. During an active duty session in that pilot, the fused provider requests high-accuracy fixes at a one-second interval when measured or inferred movement is at least 1 m/s, and adapts to 15 seconds when stationary. Fine location permission is required for high-accuracy mode; coarse-only sessions use balanced priority at 30 seconds. These are requested intervals, not guaranteed Android delivery rates. Native GPS fallback is enabled only in the location pilot or with Link, and starts if fused registration fails or Fused reports unavailable; Fused request transitions are serialized and stale completions are ignored. Fallback stops on Fused recovery, permission loss or service shutdown, and disabled GPS is retried when the provider is enabled again. Runtime permission changes are checked every three seconds. Fixes need valid coordinates, available finite accuracy no worse than 10 km, and a nonfuture monotonic observation time before raw local telemetry is retained. Raw acceptance is separate from live-map (≤100 m, ≤15 s), route-analysis (≤50 m, ≤30 s), and radius-quality candidate (≤20 m, ≤5 s) thresholds; those thresholds do not authorize campaign delivery, which still requires server permits and proof policy. New duty points retain their source (`FUSED` or `NATIVE_GNSS`) and assignment epoch; exact replays and near-identical cross-provider callbacks within 250 ms are deduplicated, preserving later one-second samples. The API validates assignment epochs against the driver's shift window, while callbacks from an old service generation, driver, duty, or shift are refused. Native GPS is a fallback for the same phone observation stream, not an independent screen measurement. Server Pulse route aggregation now applies the versioned `location-engine-kalman-1` filter only to retained observations; it preserves raw samples, rejects outliers without bridging their coverage, and resets at long gaps and assignment exclusions. Its provisional thresholds and summaries are not field validated and do not affect pay or campaign eligibility. Driver-to-screen positioning travels through authenticated Link (disabled by default) as signed, assignment-bound, encrypted phone-origin telemetry with a short authorization lease, labelled with the provider that produced it. It remains distinct from screen-native GNSS, playback proof and radius eligibility. Android live filtering and field-quality acceptance remain incomplete.

Ending duty or withdrawing consent stops phone capture and the Link radio before any network call. The stop is kept on the phone until OORO confirms it, and while it is waiting no restart or dashboard refresh resumes that duty.

Live admin positions are off unless `OORO_LIVE_TRACKING_ENABLED=true` on the API and `OORO_LIVE_TRACKING_PUBLIC_URL` is set on the web server. The web server exchanges the admin's HttpOnly session for a ticket signed with its own derived key: 30 seconds, one socket, carried as a WebSocket subprotocol and useless as an access token. The socket (`/api/live-tracking`) checks the origin against `CORS_ORIGINS`, re-checks the session, role and second factor every ten seconds, and sends a snapshot followed by changed screens only. It polls the database once per process every two seconds, so it is near real time, not instant. The page keeps its 30-second list refresh as a fallback. The proxy in front of the API must allow WebSocket upgrades; that is not verified on staging.

`GET /api/admin/proof-of-play/:proofId/location` gives evidence of where a play happened. A proof stores the screen's recorded fix nearest in time to the start of the play (at most ten minutes before or two after). Judged against an area, a play is `INSIDE` or `OUTSIDE` only if that holds everywhere the vehicle could have been, given the fix's accuracy and the time gap; otherwise it is `UNCERTAIN`. It changes no proof status, billing, pay or radius decision. Confidence, anomaly and screen-to-phone comparison rules exist in `location-confidence.ts` with provisional thresholds; no endpoint or alert uses them yet, and they never alter or merge observations.

## Unified Screen OS configuration

The private integration baseline is unified player `c36af2e`, 0.3.5-rc.6 (version code 15). Backend configuration is in `apps/api/src/screen-os.ts`, domain contracts in `domain/screen-os*.ts`, and the screen detail page hosts the configuration interface. Only `apps/api` migrates its new configuration/source tables.

`POST /api/deviceos/enroll` retains single-use DeviceOS codes and additionally accepts an authenticated Screen Player bearer token, or an active screen recovery code. It issues a separate scoped management credential; re-enrollment revokes earlier management credentials and cancels unfinished commands, including received/processing/pending-confirmation commands. Existing rc.6 still uses its management enrollment screen; automatic use of the bearer path needs a later client change.

Each screen can publish up to twelve source-approved widget snapshots. Super Admins approve the public source URL, authorized types, license/editorial evidence and maximum age; device writers author snapshots on individual screens or existing screen groups. Group publishing previews up to 200 targets and checks both membership and each configuration revision in one serializable transaction; any stale target rejects the entire publication. The shared publishing rule lives in `domain/screen-widget-publishing.ts`. Both source age and content expiry are enforced, and the delivered expiry is capped to the approved maximum age for offline use. Expiration, source withdrawal and configuration revisions change the manifest version. No provider network request occurs during manifest delivery. There are no configured live providers or generated live observations: operators must supply authorized snapshots. Provider polling and commercial reward/poll redemption remain separate integrations requiring approved providers and rules.

Technician provisioning uses an independently random 32-byte secret per screen, encrypted at rest with authenticated encryption bound to the screen and derived from `DOCUMENT_STORAGE_KEY`. Current eight-digit codes require fresh administrator MFA, explicit screen authorization (Super Admin can administer all screens), and a committed audit entry for every view. Five long recovery codes are revealed once; only salted hashes enter the authenticated device manifest. Withdrawing access sends an empty secret. rc.6 enforces recovery consumption locally. `/api/device/technician-audit` accepts idempotent later-client recovery reconciliation; rc.6 does not upload those events. Revocation reaches offline screens only at their next successful sync.

Lost-item and support widgets receive display-bound passenger URLs valid for at most ten minutes. Tokens live in URL fragments, never contain device credentials, and are consumed once through `/passenger` and `POST /api/v1/passenger`. Brightness requests still need a valid active driver shift. Lost-item/support reports can be submitted without one and enter the existing operations queue.

The reported capability profile derives landscape dimensions and widget types from DeviceOS reports; offer-QR publication requires a fresh report of at least 1280×720. A 1024×600 screen is refused for those layouts. This is protocol eligibility, not certification of physical panels or resource budgets. Existing custom-layout certification gates remain in force. Heartbeats also accept pixel dimensions, density, orientation and temperature.

Per-device update pause and explicit maintenance bounds are configured on the screen page. Screen Player targets are withheld and downloads refused outside the device window; delivered target windows intersect device and rollout bounds. Post-install health reconciliation remains visible outside that window. An already downloaded package or offline device cannot be recalled remotely. Keep physical acceptance and signed OTA verification as release gates.

The screen health endpoint groups interrupted power/process proofs separately from ordinary failures. They retain the backward-compatible `FAILED` status and are never completed/billable plays. Radius balance holds already count only unspent, unexpired permits, so a missing proof releases its reservation when its permit expires. Sponsor withdrawal explicitly suppresses scheduled sponsor fallback and queues a durable manifest sync.

## Proof of play

Proof events carry idempotency keys and occurred/received timestamps. A playback request or command acknowledgement is not proof. Video proof starts at the first rendered frame, image proof after the draw. Only server-validated proof can affect billing or earnings:

`mobility event → server ride verification → display session → playback → validated proof → earnings → append-only ledger → payout`

## Driver app

`RIDE_ACCEPTED` and `TO_PICKUP` never start advertising or earnings. Notifications are normalized on the device; raw notification text is not uploaded and AccessibilityService is not used. Debug builds use a mock API (OTP `000000`, pairing `742981`) and share the release application ID, so never install one over the official app. `isolated` is the safe test variant.

**Screens, shifts and dimming.** On the admin screen page an operator issues a driver code (single use, ten minutes). Redeeming it in the app pairs the screen to the driver's verified vehicle and grants `DriverAccess`; it is not a Screen Player code and cannot enrol a device. Relief drivers are granted access on the same page. A screen shift (`POST /api/v1/driver/switch`) names the active driver of a vehicle and is separate from the location duty session: "Start duty" takes the shift only when the driver has exactly one screen. Only the shift holder can request a temporary dim.

**Driver access rules.** A code can be issued only for a screen an administrator has put on a vehicle, and only that vehicle can redeem it. Ten wrong codes block that driver for thirty minutes. Unpairing, deleting or moving the screen, or handing the vehicle to another driver, ends open shifts and withdraws access; all shift starts and ends are audited.

## DeviceOS

Enrollment codes are single-use and expire in ten minutes. The agent runs in non-owner observation mode, so installs may need on-device confirmation. Before installing, it checks SHA-256, package, version, minSdk and signing certificate. There is no remote shell, factory reset, automatic downgrade or uninstall. The API still serves the DeviceOS routes during the compatibility window.

**Screen credential renewal.** A player whose token is more than 30 days old asks `POST /api/device/rotate-credential` for the next one. The old token stays in force until the new one is first used, so a lost response or a restart costs nothing, and then works for ten more minutes for requests already under way. Renewed tokens last 180 days and then answer `DEVICE_AUTH_EXPIRED`; the screen must be paired again. Tokens from before renewal have no end date until their first renewal. Unpairing, removal or a new pairing ends the current, waiting and replaced token at once, and a blocked screen or one being removed cannot renew. The screen's identity, history and device id never change. The device management credential is separate and follows the same rules through `POST /api/deviceos/rotate-credential`, which the player calls after 30 days; a repeated request id is refused, and asking again with a new one replaces a credential that was never used. An administrator's rotation ends the old one immediately.

**End of a pairing.** Unpairing, removal, or moving a screen to another vehicle ends the screen token, its device management enrolment and every command not yet carried out, in one transaction. A device paired again must be enrolled for management again.

**Credential recovery for technicians.** A screen that shows its pairing page, or whose API answers 401, has lost its token (unpaired, removed, or offline for more than 180 days): issue a recovery code on the admin screen page and enter it on the screen; its identity, history and waiting proofs are kept. If the screen plays but the DeviceOS page shows it revoked or silent, issue an enrolment code there (ten minutes, single use) and enter it in the technician panel under device management. A failed renewal needs no visit: the screen keeps its present token and asks again after six hours. For a stolen or copied token, unpair or revoke first, confirm the device answers 401, then pair again.

**Command authorization.** A player asks the server before every command by reporting `PROCESSING`, and acts only when the answer is `PROCESSING` (`DELIVERED` from an older API). Without an answer the command waits on the screen and is asked about again; a cancelled, expired, settled or unauthorized one is never run. This holds for every command type and for commands saved before a restart. Playing already authorized content offline is separate: it follows the playlist lease and needs no command. Only acknowledgements of finished work are sent again after an outage. DeviceOS commands follow the same rule.

**Recording plays.** Every play, main or sponsored, is in the journal on disk before it is shown; if that is refused it is not shown. Commits are forced to disk. The player keeps 4 MB aside: when storage refuses the end of a play, it gives that space up, records the end at once, and starts no new advertising until the space is held again. If even that fails, the record waits in memory (at most 32) and is retried, slowing to once a minute; a power cut then loses how the play ended, and it is reported as unknown. Playing time is saved every five seconds. Only a completed play counts, keeps its delivery or is billed: one cut short is reported as `INTERRUPTED`, `UNKNOWN_POWER_LOSS` or `UNKNOWN_PROCESS_DEATH`, and a sponsored display under one second is not reported.

**Playlist lease.** Content plays offline only inside the lease of the last authenticated playlist (at most 15 minutes). A new playlist is accepted once all its files are verified. Until then the screen keeps the accepted one, and each response that lists the same content again renews its lease, so a file that cannot be downloaded does not stop ads that are already approved. Withdrawn, changed or metered content is not renewed, nor is anything while an emergency item is waiting.

**Command support.** Each heartbeat lists the command types that screen can carry out, and the API refuses others with `COMMAND_NOT_SUPPORTED`; a player that sends no list gets only the original types. `REBOOT_DEVICE` needs Android device-owner status and succeeds only after the boot counter has risen. `PAUSE_PLAYBACK` succeeds only once nothing is playing, survives restarts and ends with `RESUME_PLAYBACK` or unpairing. `START_SESSION` and `STOP_SESSION` are recorded on the screen, which does not name the ride in its proofs, because that link decides driver incentive pay. For reporting, `GET /api/admin/proof-of-play` returns an `attribution` for each play: the driver, duty session and ride on record for that screen when the play began. It is worked out on every read (`apps/api/src/domain/playback-attribution.ts`), never stored and never used for pay; unverified plays, cancelled rides and overlapping records are named as such instead of guessed. `RETRIEVE_DIAGNOSTICS` returns only measured values; what the device does not expose is left out.

**Command delivery.** Both device APIs deliver at least once: a command is offered again until the device reports on it, so a lost response loses nothing, and devices act on a command id only once. Screen Player: `GET /api/device/commands` re-offers a delivered, unacknowledged command after 60 seconds. Its states are `QUEUED`, `DELIVERED`, `RECEIVED` (stored on the screen, waiting its turn), `PROCESSING` (being carried out), then `ACKNOWLEDGED` (done), `FAILED`, `EXPIRED` or `CANCELLED`; older players skip the two progress states. Progress never sets `acknowledgedAt`, which the proof cutoff reads as "the screen had heard". A restart is done only when a new player instance resumes, and a health check only when the server has accepted a fresh heartbeat. A command the server has closed is not carried out. If it was cancelled or timed out after the server had allowed it to start, the screen's own result is still recorded, with `closedAs` in the audit; a closed unpair stays closed. Release the API before a player that reports progress: an older API records any report as `acknowledgedAt`. DeviceOS: `GET /api/deviceos/commands` offers it on every poll; it expires after one hour (the agent polls every 15 minutes), as `FAILED` with `EXPIRED` (never delivered) or `EXPIRED_UNACKNOWLEDGED`, and a later result from the device replaces that. A repeated or out-of-date acknowledgement answers 200 and changes nothing. A failed action is not retried automatically; an operator issues it again. Delivery speed does not affect billing: the proof cutoff is enforced by the server.

Release: register the package, upload the signed APK, verify package, version and certificate, approve, canary one device, then expand. On failure pause the campaign, keep the release records, and ship a fix with a higher version code. On credential compromise revoke the device, confirm requests are rejected, then re-enroll.

**Cutover to the split service is not approved.** It requires staging comparison against a database clone, enrollment, revocation, download and idempotency tests, then a canary with a rollback switch. Only `apps/api` may run migrations.

## Partner API

Contract: `openapi/partner-v1.yaml`. Incoming mobility events need explicit consent and accept only coarse fields. Webhooks are signed `HMAC-SHA256(secret, timestamp + "." + body)` with bounded retries. No real ride-hailing provider is connected.

## Public search pages

Location content comes from `src/data/seo/locations-registry.ts`; do not invent inventory, coordinates or ratings. Incomplete records stay noindex. IndexNow is off unless `SEO_INDEXNOW_ENABLED=true` with `SEO_PUBLISH_SECRET` and `INDEXNOW_KEY`; after deployment the publisher calls `POST /api/seo/publish` with the bearer secret.

## Vehicle studio

`/studio` loads GLB models with named meshes (`Screen_Passenger_Display`, `Slot_Rear_Panel`, `Body_Paint` and others) in metres, +Y up, front −Z. The contract is `components/studio/vehicle-contract.ts`; model credits are in `public/models/CREDITS.md`.

Studio keeps the interactive preview at a bounded device-pixel ratio and offers Standard, High and Maximum PNG exports (1024, 2048 and 4096 px longest edge). Export dimensions are limited by the active WebGL texture/renderbuffer capabilities and a 12-million-pixel working-set budget; any limit is shown with the actual dimensions. GPU readback and PNG encoding have bounded deadlines. A failed higher-resolution export retries at Standard and reports the downscale; a second failure preserves the configuration and leaves the text brief available. Full resolution is therefore conditional on browser and device graphics resources, not silently replaced by a fixed 1024 px export.

## Deployment

**Intended:** remote VPS running Coolify with Traefik, Cloudflare in front, PostgreSQL reachable only by the services, and R2. A Vercel frontend backup capability is retained. **Unverified:** which services exist, which build pack each uses, and whether pushing to `main` auto-deploys. Check Coolify before merging.

The current GitHub branch-protection API returns HTTP 403 on this private repository's plan. Treat protection settings as unknown; this response does not mean the branch is unprotected. Until settings are visible, use this manual merge record: an independent reviewer must approve the exact PR head in GitHub; a separate maintainer must verify each required check on that head and target and record the result; and the deployment operator must confirm Coolify will not deploy the merge. Merge through the normal GitHub path only. Never use an admin override, skip a failed or pending required check, or represent this manual process as technically enforced branch protection. If the deployment safeguard cannot be verified, keep the PR unmerged.

| Service | Build | Port | Health |
| --- | --- | --- | --- |
| API | `Dockerfile.api`, or Nixpacks with `nixpacks.toml` | 8080 | `/health/live`, `/health/ready` |
| Web | `Dockerfile.web` | 8080 | `/` |
| DeviceOS API | `apps/deviceos-api/Dockerfile` | 8081 | see `apps/deviceos-api/src/server.ts` |

For Nixpacks: Node 22; build `pnpm --filter @ooro/api exec prisma generate && pnpm --filter @ooro/api build`; start `pnpm --filter @ooro/api start`.

**Environments.** Staging and production use different databases, roles, secrets and hostnames (`api-staging.theooro.com` versus `api.theooro.com`). Never reuse production credentials in staging.

### Environment configuration

Names are in `.env.example` and `apps/api/.env.example`. Secrets go in Coolify's runtime secret store, never in build arguments, images or Git.

| Scope | Variables |
| --- | --- |
| API | `NODE_ENV`, `DATABASE_URL`, `JWT_SECRET`, `ADMIN_MFA_ENCRYPTION_KEY`, `CORS_ORIGINS`, `ADMIN_WEB_BASE_URL`, `EMAIL_FROM`, `EMAIL_PROVIDER_API_KEY`, `OTP_PROVIDER` and its settings |
| Web | `OORO_BACKEND_API_URL`, `OORO_SESSION_SECRET` (32+ characters), `DATABASE_URL` |
| Creative media (web) | `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `PUBLIC_ASSET_BASE_URL` |
| Private documents | `DOCUMENT_STORAGE_*`, `DOCUMENT_SCAN_MODE`, `DOCUMENT_SCANNER_HOST`, `DOCUMENT_SCANNER_PORT` |
| Creative scanning (web) | `DOCUMENT_SCAN_MODE=remote`, `DOCUMENT_SCANNER_HOST`, `DOCUMENT_SCANNER_PORT`; optional `DOCUMENT_SCANNER_TIMEOUT_MS` (default 60000), `DOCUMENT_SCANNER_RETRIES` |
| DeviceOS | `DEVICEOS_STORAGE_MODE=s3`, `DEVICEOS_S3_*`, `DEVICEOS_DOWNLOAD_BASE_URL`, `DEVICEOS_AAPT2_PATH`, `DEVICEOS_APKSIGNER_PATH`, `DEVICEOS_ROTATION_APPROVED_CERT_SHA256` (only once a new signer is approved) |
| Payments | `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Live layout assignment (API) | `OORO_LIVE_LAYOUTS_ENABLED=true` |
| Admin live map (web) | `OORO_ADMIN_MAP_PROVIDER_APPROVED=true`; provider `google-maps-js` with its restricted browser key, provider `raster` with `OORO_ADMIN_MAP_TILE_*`, or provider `maplibre-gl-js` with public HTTPS `OORO_ADMIN_MAP_MAPLIBRE_STYLE_URL`, attribution and license |

Live Standard V3 assignment needs a Super Admin, a published revision and a screen that is paired, on player 0.3.5 or newer and reporting live-layout, sponsored-slot and quota support. It has not been verified on hardware, and custom layouts cannot be published. The Google map key should be restricted to the Maps JavaScript API and the admin origin; without a provider the live map still lists screens.

The MapLibre GL JS renderer reads a public style JSON URL and sends no screen coordinates to the tile host. Admin map locations are shown as live only while the fix is at most 15 seconds old and the device heartbeat is online; fixes up to five seconds in the future are tolerated for clock skew, and older or more future-dated fixes remain visible as stale. The referenced style, vector tiles, glyphs and sprites must use a licensed OSM-derived dataset, include required attribution, and be served from approved infrastructure such as Cloudflare R2. A configured style URL is not evidence that the style or data has been licensed or that R2 is serving it. MapLibre is disabled unless the provider approval flag and complete public style configuration are present; current hosted map data and tile delivery remain unverified.

`DEV_MOCK_OTP_ENABLED` must be `false` in production. A staging-only OTP test path exists (`OORO_DEPLOYMENT_ENV=staging`, `OORO_STAGING_OTP_TEST_MODE`, `_PHONE`, `_CODE`); never enable it in production.

`GET /api/admin/creative-storage/status` reports whether R2 settings are present. It does not contact R2. **Live R2 access and on-device playback are unverified.**

Document malware scanning uses a private ClamAV (`ops/staging-clamav/docker-compose.yml`): same private network, no published port, pinned image. Test with a synthetic PDF and EICAR only; an outage must block uploads.

Creative uploads (web) and company-asset documents (API) are scanned by the same ClamAV before they are stored, and refused if it cannot answer. A deployment must:

- Give the **web** service the scanner settings above and put it on the ClamAV private network. Without them, production creative uploads answer 503.
- Run ClamAV with `ops/staging-clamav/clamd.conf`, which the compose file mounts: size limits above the 100 MB creative limit and `AlertExceedsMax yes`, so a large file is never passed unexamined. Then check the container is healthy and upload a 100 MB video on staging.
- Allow the API's asset storage credentials to get, put and delete objects. A scanned asset document is copied to `asset-documents-reviewed/`, which no upload URL can overwrite.

Files stored before this release were not scanned.

## Required checks

Pull requests to `main` must pass `validate` (types, lint, API, DeviceOS and Layout Studio tests, builds) and `e2e` (every browser suite, including the flag-gated ones, on disposable databases). Run the browser suites locally with `scripts/ci/e2e.sh public|gated|workspaces`; the header of that script lists what it needs. A skipped test fails the run.

## Capacity and scaling

Measured on one development machine (12 cores, 7 GB RAM, default PostgreSQL, one API process sharing the host) with `scripts/load/fleet-load.mjs`. These are not production figures; rerun it on staging.

| Screens | Publish one campaign to all (request / background / activate) | Manifest requests/s | Heartbeats/s |
|---|---|---|---|
| 500 | 20 ms / 0.1 s / 30 ms | ~620 | ~300 |
| 10,000 | 0.1 s / 2 s / 0.25 s | ~870 | ~310 |
| 40,000 | 0.4 s / 18 s / 1 s | not run | not run |

Proof upload stored ~540 plays/s (50 per request, about 5 s per request under 50 concurrent uploads). No errors in any run. Empty history, no QR codes, no real network or media downloads.

Projected load per screen: a heartbeat every 90 s, a manifest request every 180 s, and about one play per 10 s of screen time.

| Screens | Heartbeats/s | Manifests/s | Plays/s | Heartbeat rows per day | What to add before this size |
|---|---|---|---|---|---|
| 500 | 6 | 3 | 50 | 0.5 M (~0.2 GB) | Heartbeat retention; watch disk |
| 1,000 | 11 | 6 | 100 | 1 M | Same |
| 5,000 | 56 | 28 | 500 | 5 M (~1.8 GB) | Faster proof ingest; database on its own host; 2 API processes |
| 10,000 | 111 | 56 | 1,000 | 10 M | Time partitions for heartbeats and plays; connection pooler |
| 25,000–50,000 | 280–560 | 140–280 | 2,500–5,000 | 24–48 M | Cached manifests; queued proof ingest; separate worker host; rollup reporting; read replica |
| 100,000 | 1,100 | 560 | 10,000 | 96 M (~36 GB) | All of the above, plus archival and load tests on the target infrastructure |

Each new creative is downloaded once per assigned screen (screens × file size), so serve media through a CDN. Add API processes when CPU stays above 60% or p95 heartbeat latency passes 500 ms; the API keeps no session state, and publish jobs are claimed with row locks, so more processes are safe.

## Backup and restore

`scripts/backup/backup.sh` writes an encrypted `pg_dump` with a manifest of row counts and ledger sums from the same snapshot. `scripts/backup/restore-verify.sh` restores it into an empty database whose name contains `restore`, `verify` or `drill`, and compares both. `--help` on either lists the settings; the connection comes from `PG*` variables and the passphrase from a mode-600 file.

This is **daily-dump level only, not WAL archiving or point-in-time recovery**: a restore loses everything written since the last dump, so it does not meet a 15-minute recovery point. It does not copy object storage, database roles or grants, or the keys that encrypt documents, payout details and MFA secrets; without those keys the restored rows cannot be read.

Nothing schedules it. An operator must run it daily with client tools at least as new as the server (`PG_BIN`), copy both files off the database host with separate credentials, keep the passphrase elsewhere, set retention, alert on failure and repeat the restore check regularly.

**Drill, 29 December 2026, local synthetic data only** (PostgreSQL 17.5, full migrated schema, about 100,000 ledger rows, writes continuing during the backup): restore verified 147 table counts and 28 sums, the schema matched `schema.prisma`, and restoring over the source or a filled target was refused. Not yet run against staging data.

## Release, migration and rollback

1. Confirm the target database identity. Back it up and test a restore.
2. Review every pending migration, including `pnpm --filter @ooro/api exec prisma migrate status`.
3. Run `pnpm --filter @ooro/api exec prisma migrate deploy` once, as a controlled release job, **before** the new API takes traffic. Never use `migrate reset` or `db push` on a shared database. The Docker images do not migrate on start.
4. Deploy API, then web, from the same reviewed commit. Keep clients compatible: players update after the backend.
0. To read the staging configuration, run `scripts/release/coolify-staging-check.sh <private coolify.env>`: it needs `COOLIFY_URL`, `COOLIFY_API_TOKEN`, `COOLIFY_APP_UUID` (and `COOLIFY_API_APP_UUID`, `COOLIFY_DEVICEOS_APP_UUID`, `COOLIFY_DB_UUID`), sends only GET requests and never prints values. Keep that file outside the repository.
5. Smoke test: `BASE_URL=… API_URL=… scripts/release/staging-smoke.sh` (set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_MFA_CODE` and `SMOKE_REQUIRE_ADMIN=true` in a protected shell for admin checks).
6. After a production release, run `API_URL=… scripts/release/admin-smoke.sh` with `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_MFA_CODE` of an enrolled administrator in a protected shell; it reads only (apart from sign-in and sign-out) and fails if Radius or live layout assignment is enabled.
7. Production only after staging acceptance and explicit authorization.

**Campaign operations release.** Migrations add two indexes with `CREATE INDEX CONCURRENTLY` (so they do not block heartbeats) and two new tables for bulk publishing; rollback is redeploying the previous web and API commit, and the indexes and tables can stay. Run `prisma migrate deploy` before the new web and API take traffic. Publish jobs are processed by the standalone API process, so it must be running. If an index build is interrupted, drop the invalid index before rerunning. Before production, on staging:

- Submit a video as a client. The web service needs `ffmpeg`, and videos submitted before this release must be uploaded again before they can be scheduled.
- Record a payment as Finance and publish one campaign to a test screen, then pause it.
- Check running sponsored campaigns: the next save or resume is refused on a screen with no free sponsored slot.

For radius permit migrations, stop new permits and drain holds first. The guest order decimal migration widens integer columns; do not reverse it.

**Guest order amounts and the rollback floor.** `20261228090000_guest_order_amount_column_names` renames `subtotal`, `tax`, `total` and `refundAmount`. A release that reads them as integers, and would silently drop paise, now fails with "column does not exist" instead. So:

- Stop the old API before migrating; while both run, the old one cannot serve guest orders.
- The oldest safe rollback target is the first release that contains this migration.
- If something older must run anyway, guest orders stay unavailable on it. Restore the old names only after this returns 0, inside a maintenance window, and rename forward again before redeploying:

```sql
SELECT count(*) FROM "GuestCampaignOrder"
WHERE "subtotalAmount" % 1 <> 0 OR "taxAmount" % 1 <> 0 OR "totalAmount" % 1 <> 0 OR coalesce("refundedAmount", 0) % 1 <> 0;
```

**Rehearsal, 25 December 2026, local synthetic data only.** From the schema before `20261225120000`, with zero, maximum 32-bit and ordinary amounts and live sessions: every later migration applied, amounts were unchanged, the schema matched `schema.prisma`, privileged sessions were revoked and a driver session kept, a `pg_dump` taken before the upgrade restored identically, and a client generated from the previous release was refused on both read and write of the renamed columns. **Still required:** the same on a clone of staging data.

**Rollback.** Redeploy the last known-good image; do not rebuild a moving branch. Leave additive migrations in place. For an incompatible change, restore the backup to a separate database, verify it, then plan the data move. Do not edit `_prisma_migrations`. For Android, pause the rollout and ship a higher version code with the same signer; never uninstall or clear data.

### Screen OS integration release

The seven migrations after `main` at `7d172e13`, applied in name order by one `prisma migrate deploy` before the new API starts:

| Migration | Change | While it runs |
|---|---|---|
| `20261231113300_link_location_lease` | New table | Nothing existing is touched |
| `20261231194100_duty_location_assignment_epoch` | Two nullable columns, an index and a foreign key on `DutyLocationEvent` | Blocks duty location writes while the index builds; measured at about a second per million rows on a desktop, so check the table's size first and use a quiet hour if it is large |
| `20261231210000_link_location_purpose_lease` | Nullable column on `LinkGrant` | Instant |
| `20270101190000_pulse_location_engine` | Marks retained Pulse sessions for recalculation | Rewrites those rows; Pulse is off, so normally none |
| `20270102090000_display_command_evidence` | Nullable or defaulted columns on `DisplayCommand` and `Display` | Instant, but waits for a short lock on both |
| `20270102100000_display_credential_renewal` | Nullable column on `Display`, new table `DisplayTokenRenewal` | Same |
| `20270102110000_credential_renewal_keeps_assignment` | Replaces the function behind the trigger `invalidate_display_assignment` | Instant |

The last one matters for every renewal. The trigger ends the driver's access and shift and cancels the open ride when a screen's token or vehicle changes, because that used to mean a new pairing. It now lets one change through: the token in `DisplayTokenRenewal` that the server issued to replace exactly the present one, with the vehicle unchanged. Apply it together with `20270102100000`; with only the earlier one, a renewal during a ride would cancel the ride. Renewal keeps the driver's access, shift, duty session, ride, pairing, campaign assignments and recorded proofs; `display-credential.integration.test.ts` checks each. No migration rewrites existing screens, shifts, rides or proofs.

Compatibility, oldest supported combinations:

| Player | API | Result |
|---|---|---|
| Released (0.3.5-rc.10 and earlier) | New | Works. Never renews, so its tokens have no end date. It reports no command list and is offered only the original command types |
| New | Previous | Plays and reports proofs. Screen renewal answers 404: the token is kept and asked for again after six hours. Management renewal is the old immediate one, so a lost response means enrolling the device again |
| New | New | Everything; renewal after 30 days |
| Either | New API, previous schema | Not possible: migrate first |
| Either | Previous API, new schema | Works; this is the rollback state |
| Link, Pulse, live positions | New | Off unless their flags are set on both sides |

Deploy order: migrations, `apps/api` and `apps/deviceos-api` together, web, then players through OTA, one canary first. `versionCode` is still 21 (0.3.5-rc.10), as on `main` and the highest in any branch on 2 January 2027; OTA offers only a higher one. 22 is the next free number in Git, but 17 and 19 were never committed, so first compare with the releases registered in DeviceOS and the APKs handed out, and let the integration owner assign it.

Going back:

1. Pause the OTA campaign. Players already updated keep working with either API. Android refuses a lower version code, so a faulty player is replaced by a fixed build with a higher one and the same signer; never uninstall or clear data.
2. Redeploy the previous API, DeviceOS API and web images. Leave all seven migrations in place, above all the replaced function: nothing in the previous release depends on the old one.
3. A screen whose renewal was issued but not yet used when the API went back is refused once, then returns to the token it replaced, which the previous API still knows. It stays paired.
4. While the previous API runs, tokens that were renewed still work and their end date is not enforced. A screen paired again in that time gets a token without one; the end date left on its row is ignored when the new API returns.
5. To stop renewals without a rollback there is no switch; a screen that cannot renew simply keeps its present token.

### First admin and password setup

```sh
NODE_ENV=production ADMIN_BOOTSTRAP_CONFIRM=I_UNDERSTAND \
ADMIN_BOOTSTRAP_PHONE=… ADMIN_BOOTSTRAP_NAME=… ADMIN_BOOTSTRAP_EMAIL=… \
pnpm --filter @ooro/api admin:bootstrap      # refuses if any admin exists

NODE_ENV=production ADMIN_PASSWORD_SETUP_CONFIRM=I_UNDERSTAND \
pnpm --filter @ooro/api admin:password-setup # optional ADMIN_PASSWORD_SETUP_EMAIL
```

### Historical guest order reconciliation

**Not performed; no MongoDB export is in this repository.** `apps/api/scripts/reconcile-guest-orders.ts <export.json>` is dry-run by default and never connects to MongoDB. Back up both stores, dry-run against a PostgreSQL clone, resolve conflicts and currency totals with Finance, then run once with `--execute --authorize-import=<change-id>` and dry-run again. Never delete the Mongo source.

### Android release signing

Release builds of Screen Player and the DeviceOS agent require `OORO_ANDROID_SIGNING_STORE_FILE`, `_KEY_ALIAS`, `_STORE_PASSWORD` and `_KEY_PASSWORD`. Use the exact signer already on fleet devices; do not create a new keystore. Check with `apksigner verify --print-certs`. A signer mismatch blocks the update. The approved production signer has not been finally confirmed.

The one exception is a planned rotation from the fleet's signer: sign with an APK Signature Scheme v3 lineage (Android 9 and later), list the new certificate in `DEVICEOS_ROTATION_APPROVED_CERT_SHA256`, and register the fleet's current APK as a release before the rotated one. The API refuses any other certificate change. Rotation is one way. An updated player that no longer matches its installer verification can still confirm the version it runs, but is offered nothing new until re-verified.

Never run `connectedDebugAndroidTest` with physical boards attached; use `apps/screen-android/scripts/connected-test-safe.py` against one disposable emulator. For kiosk mode, reboot and silent updates, a separately authorized factory-fresh test board must have Screen Player itself as its single Device Owner (`com.ooro.screenplayer/.kiosk.OoroDeviceAdminReceiver`). Without it an update needs confirmation on the screen and `REBOOT_DEVICE` is refused. A board still owned by the earlier agent (`com.ooro.deviceagent`) gets neither from the player; moving it means a factory reset. Never reset an enrolled board or change ownership without separate authorization.

## H616 acceptance checklist

Run on the actual H616 hardware against staging, with release-signed builds, before the 100-screen rollout. Record box model, Android version, build numbers and date with each result. "Automated" says what the test suites cover; it is **not** evidence about hardware.

| Area | Steps | Pass when | Automated | Physical result |
|---|---|---|---|---|
| Screen pairing | Pair a factory-fresh player with a screen recovery code; re-pair the same box after clearing app data | One screen record, `PAIRED`, heartbeat within 1 minute | API | Not run |
| Boot and automatic launch | Cold boot ten times, with and without a network | The player is in front every time without a touch; note the seconds from power to first advertisement | None on hardware | Not run |
| Kiosk recovery | As Device Owner: press Home, Back and Recents, open the notification shade, plug in a keyboard | The passenger cannot leave the player; the technician code still opens the technician panel | Player unit tests | Not run |
| Application restart | Send `RESTART_PLAYER`; separately force-stop the player from `adb` | Plays again by itself after the command; the command succeeds only after the restart; note what a force-stop needs | Player unit tests | Not run |
| Device reboot | Send `REBOOT_DEVICE` as Device Owner, then on a board that is not | Succeeds only after the board has come back; refused on the other board | Player unit tests and API | Not run |
| Device authorization | Unpair from admin while online, then while offline; try a revoked code | Removal pending until the player confirms; playback stops; revoked code refused | API | Not run |
| Unpair and pair again | Unpair, pair the same board, then enrol it for management again | Old token refused at once; the open shift ends; earlier history is kept; management works only after the new enrolment | API | Not run |
| Credential renewal | On a staging copy, set the saved renewal date back 31 days on a board mid-ride; repeat cutting the network during the request, by rebooting right after it, and by putting the previous API back right after it | The token changes once; shift, duty, ride and playback go on without a gap; a lost answer is repaired by the next attempt; the screen stays paired each time | API and player unit tests | Not run |
| Media playback | Run image and video creatives in every assigned preset for 8 hours | No black frames, crashes or thermal throttling | Player unit tests only | Not run |
| Remote pause and resume | `PAUSE_PLAYBACK` during an image and during a video, reboot, then `RESUME_PLAYBACK` | Acknowledged only once nothing is playing; still paused after the reboot; no proof for the paused time | Player unit tests and API | Not run |
| Widgets and resolutions | Every preset at the panel's native resolution, and on each other panel bought | Nothing cut off, overlapping or unreadable from the passenger seat; agreed with the design owner | Browser and player unit tests | Not run |
| Offline playback | Disconnect the network during playback; separately, reboot while offline | Plays only within the server grant (15-minute lease), then stops; no playback after an offline reboot until reauthorized | Player unit tests | Not run |
| Network recovery | Drop and restore Wi-Fi and mobile data, including a captive portal | Manifest and heartbeat resume without touching the box | Partial | Not run |
| Slow connection | Limit the link to 256 kbit/s with 500 ms delay and 5% loss while a new video is assigned | The accepted playlist keeps playing; the download continues where it stopped; nothing plays before its checksum matches | Player unit tests | Not run |
| GPS | Drive a known route; deny, then restore, location permission | Fresh fixes with stated accuracy; missing location shown as missing | API | Not run |
| Radius campaigns | With `OORO_RADIUS_POLICY` set on staging, enter and leave a test radius | Delivery and charge only inside, once per completed play | API | Not run |
| Remote layouts | Assign, publish and roll back a layout while playing | Applied without restart; rollback restores the previous revision | API and browser | Not run |
| Brightness control | Calibrate `dim-floor-N`; run an admin window and a driver dim; measure the panel with a light meter | Visible change on the physical panel, never below the floor, schedule restored | API only; panel effect untested | Not run |
| Restart recovery | Cut power during playback and during a download | Boots into the player, cache passes checksum, no partial file plays | Player unit tests | Not run |
| Power cut and proofs | Cut power 20 times at different moments of a play, and once while the disk is full | No play counted twice; every play cut short, main or sponsored, is reported as unknown with the time last saved, never as completed | Player unit tests | Not run |
| Storage exhaustion | Fill the storage during playback, leave it for an hour, then free it | The current advertisement finishes, no new one starts, no crash or busy processor; waiting plays are saved and advertising resumes by itself | Player unit tests | Not run |
| Diagnostics accuracy | `RETRIEVE_DIAGNOSTICS`; compare each value with `adb`, and disconnect the GPS | Values match the board; anything not measurable is missing, never invented | Player unit tests and API | Not run |
| Proof of play | Compare a video recording of the screen with reported proof, including offline queueing | Every counted play happened, once | API | Not run |
| OTA updates | Canary one board with a higher version code; then a wrong-certificate APK, a damaged download and a power cut during the install | The update installs, silently only as Device Owner, and pairing, token and waiting proofs survive; each bad APK refused; the board still starts after the power cut | API and player unit tests | Not run |
| Driver switching | Pair by driver code, start a shift, hand over to a relief driver, end duty | Only the current shift holder can dim; old shift refused | API and app unit tests | Not run |

**Stop and report** on a burning smell, a battery or enclosure too hot to hold, repeated reboots, or a throttling warning. No unattended or thermal stress run, including the 8-hour playback row, until the cooling concerns are resolved and someone is present. For each row keep: date, tester, board serial, Android version, APK version and SHA-256, API commit, pass or fail, and a photo, video or log.

Start with one box, then ten for at least 72 hours, before scaling.

## Monitoring and incidents

`.github/workflows/website-availability.yml` probes the public site on a schedule. There is no verified error tracking, alerting, scheduled backup or backup monitoring.

For admin 5xx errors, run `node scripts/diagnose-super-admin.mjs` in both the web and API containers: it is read-only and prints only PASS/FAIL, Prisma codes and migration counts. Confirm both use the intended database, match request IDs in Coolify logs, check `migrate status` read-only, and fix through a reviewed branch.

## Security boundaries

- Never log or commit passwords, tokens, database URLs, signed URLs or keys.
- Devices never receive storage credentials.
- Keep private trip and driver data off public screens.
- HR applicant data is visible only to the `HR` role. No automatic retention or deletion is configured, because no retention schedule is approved.

## Money, delivery authorization and history

### Driver pay

Pay follows a `CompensationPlan` agreed with the driver: Finance drafts it, the primary owner approves it, and an assignment with a start date takes effect only when the owner approves that too. **No rate is built in; without an assigned plan nothing accrues.**

| Entry | Created when | Needs playback |
| --- | --- | --- |
| `BASE_COMPENSATION` | a duty session ends (of at least the plan's length, up to its daily limit) or a ride completes, as the plan says | No |
| `RIDE_EARNING` | a ride completes | No |
| `AD_INCENTIVE` | a ride completes with verified playback | Yes |
| `OORO_FUNDED_INCENTIVE` | cached playback after an advertiser's cutoff, only if the plan allows it; never billed | Yes |
| `BONUS`, `ADJUSTMENT` | entered by Finance with a reason and a reference used once | No |

Entries go `PENDING`, `VERIFIED`, `AVAILABLE`, or `REVERSED`. Payouts go `REQUESTED`, `UNDER_REVIEW`, `PROCESSING`, `COMPLETED`, or `REJECTED`, `FAILED`, `REVERSED`. OORO Control's Finance page drives every step; each change needs a fresh authenticator code. **Nothing transfers money.** "Calculate pay" accrues finished work of the last 90 days that was missed, and is safe to repeat.

### Two people for money

| Step | Cannot be taken by |
| --- | --- |
| Verify a bonus or adjustment | whoever entered it |
| Release any earning | whoever entered or verified it |
| Approve a payout | whoever reviewed it or verified the account |
| Record a payout as paid | whoever verified the account |
| Confirm an advertiser payment (only then is it in the ledger and the campaign funded) | whoever recorded it |
| Approve a refund (only then it enters the ledger) | whoever asked for it |
| Approve a compensation plan or assignment | anyone but the primary owner; the owner cannot propose one |

Refused steps answer `SECOND_PERSON_REQUIRED`. A payout also needs its account to be verified at that moment (`PAYOUT_METHOD_UNVERIFIED`).

The upgrade sets unpaid `AD_EARNING` entries to `HELD`, amounts unchanged. They cannot be verified or released; Finance reverses one and, if money is owed, enters an adjustment. Launch needs the owner and at least two Finance or Super Admin users. Financial audit rows cannot be updated or deleted through the database; a database superuser could still disable the trigger.

### Delivery authorization

Triggers record in `DeliveryAuthorization` when each screen was delivering each campaign, with the campaign's dates as they then stood. A proof is judged by when playback started:

- inside a window: `VALID`, however late it arrives, up to `OORO_PROOF_MAX_AGE_DAYS`;
- within the 15-minute lease after a cutoff, by a screen that had not acknowledged a sync since: `AUTHORIZATION_ENDED`. Not billed to the advertiser; the driver's incentive can be OORO funded;
- after the lease, or after the screen heard of the change: `AUTHORIZATION_EXPIRED`;
- otherwise: `NOT_AUTHORIZED_AT_PLAYBACK`.

The time comes from the screen's clock, so a screen with a wrong clock has its plays misjudged.

### Campaign billing

Fixed price. `CampaignLedgerEntry` is append-only; with an agreed amount set, delivery waits until it has been received. No per-play charges. Radius bookings keep their own prepaid wallet.

### Proof history

`scripts/retention.mts` `archive` totals, compresses, uploads to the private archive bucket and checks each day older than `OORO_PROOF_RETENTION_DAYS`. `prune` removes archived playback events (`OORO_PRUNE_PLAYBACK_EVENTS`) and proofs (`OORO_PRUNE_PROOFS`); both are **off by default**. A removed proof stays counted in `ProofRollup`, which every all-time report adds in, and recognised by `ArchivedProofKey`, so a resend is never stored or billed again. Proofs behind an unpaid incentive are kept. `reconcile` checks the three counts agree; `restore <day>` puts rows back. Earnings, ledgers and audit logs are never removed. Latest-play columns show only proofs still held.

### Deploying these changes

1. Back up the database. Stop the old API.
2. Run the read-only preflight, `psql "$PLAIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f apps/api/scripts/preflight-money-workflow.sql` (the URL without Prisma's `?schema=…`). If it lists anything, follow "Duplicate ride earnings" below.
3. Set `OORO_PAYOUT_DATA_KEY`. Keep it: losing it makes stored payout details unreadable.
4. Run `prisma migrate deploy` (migrations `20261231090900` to `20261231091400`), then deploy the API and web together.
5. Set `OORO_PRIMARY_OWNER_USER_ID`. In Finance, draft a plan, have the owner approve it, propose assignments and have the owner approve them. **Until then rides earn nothing**; use "Calculate pay" afterwards for work already done.
6. Drivers must add payout methods again: older ones kept only a hash.

Windows are backfilled for what is delivering at migration time. A queued play for a campaign already paused or removed by then will be refused.

### Duplicate ride earnings

`20261231091100_money_workflow` adds unique indexes on one `AD_EARNING` per ride and one payout per provider reference. On a database that already holds duplicates, `migrate deploy` fails with `23505` and every later run with `P3009`. The failed migration leaves nothing behind. Never delete or rewrite the ledger rows to get past it, and never edit the migration.

1. Stop the old API and take a backup. Keep the preflight output privately: it names drivers and amounts.
2. Finance reviews each listed ride and reference. Two payouts under one bank reference may mean money was sent twice; settle that with the bank before going on.
3. Run `psql "$PLAIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f apps/api/scripts/recover-money-workflow.sql`. It applies that migration in one transaction, with the two indexes leaving out the later copy of each duplicate by id. No row is deleted or altered, and no new duplicate can be written.
4. `pnpm --filter @ooro/api exec prisma migrate resolve --applied 20261231091100_money_workflow`, then `prisma migrate deploy`. A later migration puts unpaid `AD_EARNING` rows, copies included, on hold (`HELD`) for Finance. Copies already paid stay as they are; recovering them is a Finance decision.

Rehearsed on 29 December 2026 on local synthetic data only (`src/money-workflow-preflight.integration.test.ts`). **Still required:** the preflight against a clone of staging and production data.

### Returning to an earlier release

The migrations stay. Database triggers then protect the money, with nothing to switch on:

- an earlier release records each completed ride's earning as `LEGACY_HELD`, status `HELD`, amount 0, keeping its figure in `metadata` only;
- its payout requests fail ("payouts are suspended"), and it has no screens for any other money step;
- rides, duty sessions, proofs and authorization windows are kept;
- a ride that release starts verifying stays unfinished; the reconciliation lists it for a person to decide.

The earlier web app marks a campaign paid on one person's word, without writing the ledger. Avoid recording advertiser payments while it runs; enter any that were, and have a second person confirm them. Keep proof pruning off, since earlier releases cannot read the rolled-up totals.

After deploying this release again, run `scripts/rollback-reconcile.mts <time the earlier release started>`, check the report, then repeat with `--apply`. It rejects plays no screen was authorized for, pays held or unpaid completed rides and ended duty sessions from approved plans, and lists unfinished rides and payments missing from the ledger. A driver can finish a stranded ride in this release once consent is given.

### DeviceOS command receipts

The Android agent polls the authenticated DeviceOS command endpoint before deployment
work. It journals the returned batch in private preferences, scoped to the enrolled
device, and persists results before acknowledgement. Retries resend the result;
interrupted actions are reported failed rather than repeated. Remote task restart
requires Device Owner and a launchable non-system target. Remote uninstall remains
unsupported by the agent; it never falls back to a root shell. The server's current
one-shot delivery and ten-minute expiry require integration review against Android's
fifteen-minute periodic-work cadence; client receipts cannot recover a response lost
before persistence.

## Pulse pilot and Link continuation

Pulse is a disabled pilot (`OORO_PULSE_ENABLED` must be explicitly true in the API and web).
The API owns device-bound, duty-scoped ingestion, separate versioned consent, per-event receipts,
transactional deduplication, quality summaries and retention. Consent wording remains draft and
cannot be collected in production until approved. `/admin/pulse` shows descriptive summaries and
coverage only to roles with `pulse:read`; it exposes no sample coordinates. No Pulse metric changes
pay, eligibility, penalties or advertiser delivery. Native sampling and the PostGIS-enabled path
still require acceptance; the migration's numeric-coordinate fallback is not spatial certification.

Link protocol primitives use established library signing and sealed payloads. `link-routes.ts` owns
authenticated driver-installation and paired-screen key enrollment, active-shift grants, bounded
message ingestion, key revocation and diagnostics. `LinkProducerKey`, `LinkGrant` and `LinkDelivery`
are additive models: unique producer/event and producer/boot/sequence constraints, traffic quotas,
processing leases and retained backend receipts make direct/relay retries converge on one result.
Pulse relay calls the same consented ingestion boundary and never substitutes the relay's identity.
Screen-native Pulse batches retain their screen producer key, device binding, duty and assignment
through the BLE relay; the backend maps them to the assigned display and deduplicates the original
batch across direct and relayed delivery. Both applications retain origin messages until a backend
receipt is verified. The paired screen can refresh the backend-signed 20-second location-purpose
lease over its authenticated HTTPS grant endpoint and relay that signed grant to the phone over the
authenticated GATT session. The phone checks the server signature, current grant id, peer keys,
driver, screen, assignment epoch and expiry before using it. A one-hour grant authenticates the peer
only; it does not extend location sharing. If the screen cannot reach the backend, the lease expires
closed.
`link:read` is separate from Pulse and financial permissions; diagnostics expose no decrypted payload,
coordinates or keys. The API flag defaults off, and enabling it also requires two distinct configured
server keys. `DRIVER_LOCATION` now has a strict phone, installation, screen, shift, assignment epoch,
timestamp, coordinate, accuracy, speed, bearing and source contract. Its origin JWS binds a separate
ECDH-ES/A256GCM peer ciphertext addressed to the assigned screen key. The API checks active assignment
and producer ownership, accepts raw observations independently from the 15-second/100-meter live
position gate, and stores only one current `LinkLocationLease` per screen. Leases expire 15 seconds
after observation, are purged every 15 seconds, disappear on key revocation and never enter
`DisplayLocationEvent` or radius/ad eligibility. The authenticated screen HTTPS endpoint returns a
lease only for the current shift and paired screen. Shared BLE frame checks bind the peer ciphertext
to the local screen key; `LinkPeerJwe` implements the Android peer encryption/decryption primitive.

The Screen OS now has a feature-gated HTTPS recovery call and a separately surfaced, freshness-checked
phone-position state. It does not feed that state into native screen telemetry, playback proofs or
radius delivery. `LinkSigningIdentity` adds an AndroidKeyStore P-256 signing identity and ES256
enrollment/challenge proof primitives; its private key remains in AndroidKeyStore and a missing key
rotates the key id. Mutual challenge verification binds the JWS signer in `local` and recipient in
`peer`, and tests the phone and screen directions. A current-driver grant bootstrap resolves the phone key against the paired
screen key on the active shift. The authenticated HTTPS config includes the backend sealing SPKI.
`LinkDriverLocationCodec` produces one ES256 origin envelope with matching backend and assigned-screen
ECDH-ES/A256GCM ciphertexts, checks assignment identity and coordinates, and only returns a
phone-derived position to the screen while it is at most 15 seconds old and at most 100 meters
accuracy. That position remains separate from screen GNSS, playback proof and radius eligibility.
The Driver App enrolls its AndroidKeyStore identity, obtains the current grant over authenticated
HTTPS, captures only duty fixes, queues signed dual-encrypted envelopes durably and uses the same
outbox for direct HTTPS and BLE. Screen OS verifies server-signed grants against its AndroidKeyStore
identity, persists the public verification key and grant lease, and uses monotonic time tied to the
current boot for offline validity. Its GATT peripheral starts only while the Link pilot flag is on and
a current cached grant is valid. The Driver duty foreground service starts the GATT central after
grant bootstrap. After process death, an authenticated Driver App dashboard refresh restarts tracking
only for the server-reported active duty; a changed duty first closes the previous transport and
clears its in-memory assignment state. Android 12+ scan/connect and advertise/connect permissions are
requested by the respective applications.

GATT peers are provisional until the four-message HELLO, CHALLENGE, PROOF, ACK exchange verifies the
server grant, assignment epoch, AndroidKeyStore ES256 identities and one-use nonces. Control messages
are MTU-fragmented and reassembled under strict size and time bounds. Location frames are refused
until the mutual handshake succeeds and the grant remains valid. A changed or revoked online grant
closes the session; process restart restores only same-boot leases. Phone-to-screen location frames
are verified, durably stored under the phone producer key, decrypted for the assigned screen only,
and exposed as phone-derived positioning only while fresh and quality-qualified. The screen submits
the retained signed envelope through its authenticated device endpoint. Only backend-signed receipts
release origin queue records; the screen propagates those receipts back over the authenticated BLE
session, and the phone verifies them against the exact producer, event and digest. Direct HTTPS remains
the recovery path for either device.

An offline device cannot learn that a server assignment was revoked until its signed grant lease
expires. The one-hour grant authenticates the enrolled peer; it does not authorize sensitive location
sharing. A separately signed location-purpose lease expires after 20 seconds and is refreshed over
authenticated HTTPS every five seconds by the assigned driver's authenticated bootstrap. The server
stores the active lease expiry and binds it exactly to each signed location envelope, so an older
cached lease cannot be extended by a later screen refresh. Location capture and transfer fail closed
when that lease expires; the 15-second observation lease independently limits displayed-fix age. An offline device can
retain peer identity longer but cannot continue collecting or sharing phone location after the purpose
lease expires. This still requires security/privacy acceptance before any pilot activation.
Arbitrary screen-originated Pulse batching over BLE and physical two-device failover have not passed
acceptance. Current local tests exercise mutual challenge direction, frame interruption/reassembly,
duplicate deliveries, signed receipt verification and durable queues, but do not emulate Android radio
behavior. Keep Link disabled until independent review, privacy acceptance and physical two-device
failover gates pass. Legacy queued ride records with unknown owners remain quarantined and must never
inherit the next signed-in driver's identity.

## Link physical failover acceptance

Run this checklist only with two authorized test devices and a staging backend. Record app build IDs,
Android API levels, assignment epoch, start/end times and backend receipt IDs; redact driver and device
identifiers in the shared report. Do not use production accounts or location data. Enable Link only in
the acceptance builds.

1. Pair the Driver App phone and MBOX Screen OS to one test vehicle and active assignment. Confirm both
   receive the same server grant and complete the mutual GATT challenge. Verify an unassigned nearby
   screen fails the challenge and receives no location.
2. With both networks available, capture a phone fix. Confirm Screen OS reports phone-derived source,
   matching assignment epoch, fresh observation time and accuracy; confirm the backend has one event
   and an exact signed receipt. Replay the same event over direct HTTPS and BLE; verify one backend
   delivery and one queue acknowledgement.
3. Leave Bluetooth on and disable only MBOX Wi-Fi. Capture several fixes, verify phone durability and
   screen inbox persistence without backend acknowledgement, then restore MBOX networking. Verify
   authenticated upload, receipt propagation to the phone and queue recovery without duplicates.
4. Leave Bluetooth on and disable only phone networking. Capture and relay a bounded batch to Screen OS.
   Verify Screen OS uploads the original signed producer events and the phone accepts only exact
   backend receipts. Restore phone networking and verify direct/relay deduplication.
5. Disable both networks while retaining BLE. Transfer a bounded batch, interrupt Bluetooth during
   transfer, reconnect, and confirm full-frame restart from durable queues. Restore both networks and
   verify each accepted event has one backend result and both devices converge.
6. Stop the staging API from the test network or use an isolated staging outage window. Verify no
   peer-only receipt releases a queue. Restore the API and verify retries deliver once and propagate
   the backend receipt.
7. Change the assignment while messages are queued. Verify the old epoch cannot update the new
   screen, old messages remain pending or quarantined with their original owner, and fresh grants bind
   only to the new assignment. Verify an expired 20-second location lease stops sharing while the
   one-hour peer identity grant remains usable.
8. Force-stop both apps separately and reboot each device. Verify queues survive, expired purpose
   leases do not resume, current grants refresh over HTTPS, and stale grants or duplicate messages
   cannot create a second backend effect.

Capture Android logs locally and backend delivery diagnostics without decrypted payloads. Record
pass/fail and a reason per step. A missing device, unavailable radio, missing backend evidence or
skipped step is a failed gate, not a pass. Revoke test grants and remove synthetic assignments after
the evidence is secured.

DeviceOS includes shared Link protocol code but does not start transport. Its build flag is hard-disabled
in this checkpoint.

Cancelled rides cannot support ride compensation, including historical completed records with a
cancellation event. Verification and release recheck cancellation evidence; valid ad delivery before
cancellation remains independent. Duty-based earnings remain independent. Reaccrual never rewrites
existing earnings: differences produce an audit flag for Finance. Rollback reconciliation also
flags legacy held earnings without reversing them or creating replacement pay automatically.
Run the read-only `apps/api/scripts/preflight-cancelled-earnings.sql` and duplicate-money preflight
on an approved representative clone before migration. Existing applied migrations are immutable;
legacy migration steps that change historical earning status require policy review before a fresh
rollout. Synthetic preflight evidence does not establish that deployed historical data is clean.

Container bases are pinned to inspected image digests and pnpm to the repository packageManager;
runtimes use the node account. OS package repositories remain mutable. Image builds and writable
volume ownership require validation before rollout. Trusted proxy configuration accepts explicit
reviewed IP/CIDRs only, never universal ranges; the proxy must overwrite forwarded headers and
network policy must prevent clients bypassing it. Deployment configuration and credential exposure
remain operator verification gates; source tests alone cannot establish deployed safety.


## Optional versioned KYC scanning pilot

The default is the existing remote scanner; GuardDuty is disabled unless
`DOCUMENT_GUARDDUTY_ENABLED=true` and `DOCUMENT_SCAN_MODE=guardduty`. The pilot requires native AWS
S3 in `ap-south-1`, `DOCUMENT_STORAGE_OWNER_ACCOUNT_ID`, bucket versioning, private bucket access,
server-side encryption and configured GuardDuty Malware Protection with object tagging. No AWS
resource, IAM policy or account has been provisioned or verified by this code change.

Upload completion requires current KYC processing permission, binds the exact S3 version and actual
content checksum, and decodes PNG/JPEG with a 16-million-pixel limit. It persists a quarantined
`KycDocument` and leaves that object version intact. PDF is unsupported on this new path and remains
quarantined; the existing remote-scanner path is retained. Missing, skipped, unknown, denied or timed-out
scan results never authorize review. A bounded worker polls S3 version tags using the server's AWS
identity and expected bucket owner; it does not accept a client-supplied scan result. Scan transitions
produce deduplicated audit records and blocked-document staff alerts without document contents.

Keep separate credentials for the quarantine validator (`DOCUMENT_STORAGE_ACCESS_KEY_ID` and secret)
and clean-version reviewer (`DOCUMENT_REVIEW_ACCESS_KEY_ID` and `DOCUMENT_REVIEW_SECRET_ACCESS_KEY`).
The reviewer may read clean versions only and cannot put or tag objects. The validator may retrieve
pending versions for bounded format validation but cannot modify scan tags. Admin review rechecks
the exact version's clean tag and signs a version-specific URL with reviewer credentials. The example
`ops/private-documents/guardduty-bucket-policy.example.json` is a template with placeholders, not a
deployed policy: substitute authorized role/bucket/account identifiers and verify its deny statements
with actual assumed roles before enabling this pilot. GuardDuty alone may modify scan tags; block
public access and prohibit uploads from altering or deleting version tags.

AWS documents the tag-based boundary in [GuardDuty S3 access control](https://docs.aws.amazon.com/guardduty/latest/ug/tag-based-access-s3-malware-protection.html)
and the scan tag statuses in [GuardDuty managed tags](https://docs.aws.amazon.com/guardduty/latest/ug/monitor-enable-s3-object-tagging-malware-protection.html).
Local fake-provider/Prisma tests verify application invariants only. Real IAM/tagging/versioning,
account permissions, bucket encryption and retention acceptance remain required before enablement.
GuardDuty does not cover R2: existing creative/resume scanners remain in force. No cloud OCR or
Firebase telemetry is introduced by this path.
# Pulse Screen consent lease

Screen-native optional telemetry requires a backend-authenticated context with a 20 second maximum lease. The Screen OS anchors expiry to request start, checks it on every capture, and refreshes every five seconds while validated internet is available. Context responses are non-cacheable. If a screen is offline when a driver withdraws consent or is logged out, it can continue capture only until the outstanding request-start-anchored lease expires: the maximum unavoidable offline revocation window is 20 seconds. A delayed response cannot extend that bound. Failed refresh clears capture authority and retries after 30 seconds; consent denials quarantine queued raw observations. Local retention uses the server-time anchor advanced by the monotonic clock, not the device wall clock. If boot identity or monotonic continuity cannot be verified, queued raw observations are purged. The capture lease is held only in process memory and is lost on process death or reboot. Screen-local withdrawal is persisted until a technician explicitly allows collection again, and even then a fresh driver-consented context is required. Screen OS must remain disabled for production until privacy review accepts this bound and physical acceptance verifies it.

Driver Pulse collection uses a separate 20 second consent freshness lease and checks again against the current driver identity before each Room transaction. The duty service refreshes consent every ten seconds while location callbacks arrive. A disconnected driver phone therefore stops optional capture when its cached consent ages past 20 seconds; captured observations do not extend that authorization. Queue upload is independently revalidated by the API, and local withdrawal immediately clears the driver's pending Pulse queue.

### Individual developer database access

`scripts/developer-db/manage.py` prepares a **local synthetic development environment**, separate from the application Compose database and every live cluster. It accepts no connection URLs or remote targets. Run `python3 scripts/developer-db/manage.py provision` once; it refuses to overwrite an existing container or private state. It starts PostgreSQL 16 in `ooro-developer-db`, on its own Docker network and volume, publishes only `127.0.0.1:15432`, and runs the existing migrations through `apps/api`. The ordinary API Compose database also binds only to loopback; applying that Compose change to a running shared environment requires its usual release review.

The dedicated PostgreSQL login `ooro_dev` expires after 90 days. It has no superuser, database/role creation, replication, RLS bypass, role membership, object ownership, schema creation or temporary-object rights. It may SELECT/INSERT/UPDATE/DELETE only `LayoutTemplate`, `LayoutRevision` and `NewsAnnouncement` in `ooro_developer`. Handwritten synthetic fixtures cover those three UI models; this is not a full driver, billing or authentication sandbox. The general admin/driver seed is deliberately not used. KYC, finance, credentials, MFA and personal-data tables remain inaccessible even when empty. New tables, sequences and application functions receive no developer access by default. Do not import production or staging dumps into this cluster.

The operator's private state is outside the repository at `~/.local/share/ooro/developer-db/developer` (directory 0700; credential files 0600). `owner-password` is operator-only. `developer.env` and `developer.pgpass` contain only the new developer credential. `access.json` records expiry and delivery status. The nonsecret `pg_hba.conf` is readable by the container and allows this login into the one development database, rejecting every other database. PUBLIC CONNECT/TEMP, schema, table, sequence and application-function privileges are removed **only in this dedicated cluster**. Never reuse `policy.sql` against shared staging or production. Treat Docker access as administrator access; do not give the developer the Docker socket or group membership.

**Verification.** `python3 scripts/developer-db/manage.py verify` authenticates over TCP using the actual developer password. It checks effective table and column privileges across the application schema, role membership, PUBLIC leakage, functions, sequences, ownership and database CONNECT; proves fixture read/write and sensitive-table/DDL/file/command denials; and tests future object defaults. It checks denied connections to maintenance databases and a disposable, local production-named canary. This does **not** establish the permissions or network state of a live production server. `pnpm test:developer-db` repeats provisioning in a disposable cluster on loopback port 15433, deliberately injects PUBLIC/column/function grants and role membership to prove the audit detects them, and tests rotation and revocation. It removes its own test container, network, volume and private state.

**Remote access and delivery gate.** Until an approved host/private network, the developer's public key and an approved password-sharing service are supplied, the database stays local and no credential is delivered. Never put existing production credentials, passwords, DATABASE_URLs or vault links into Git, chat, tickets or shell command arguments. An operator should import **only** the developer credential into an organization-approved vault item shared with the verified account holder, with recipient restrictions, expiry and audit enabled. Do not share `owner-password`, the entire state directory or application environment files. Record the vault item identifier and successful receipt in the private access record; do not mark delivery complete before it happens.

On an approved host, install a dedicated unprivileged `ooro-dev-db` SSH account with no sudo, Docker group, application-secret access or interactive sessions. Review `scripts/developer-db/sshd.conf.example`, add the developer's verified public key in a root-managed authorized-keys file, and validate the effective configuration with `sshd -t` and `sshd -T -C user=ooro-dev-db,host=<host>,addr=<client-ip>` before reloading SSH. Use key options `restrict,port-forwarding,permitopen="127.0.0.1:15432"`. The SSH Match policy allows only local forwarding to the dedicated database, with no shell, remote forwarding, agent, TTY or X11. Restrict inbound SSH to approved source addresses/private-network identities; keep database port 5432 closed at host and cloud firewalls and verify published ports from outside. A private-network alternative requires per-user ACLs permitting only this endpoint; do not expose PostgreSQL directly to the Internet. Validate the SSH host key out of band. On the developer's workstation:

```sh
ssh -N -T -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:15432:127.0.0.1:15432 ooro-dev-db@<approved-host>
```

Test the actual key: the allowed tunnel must work; shell/command requests, a tunnel to production or any other port, and remote forwarding must fail. Run the account verification through the tunnel and repeat the connection test against the **actual** production endpoint via its approved administrator-controlled route, using only the developer credential. Also verify on production, read-only, that `SELECT count(*) FROM pg_roles WHERE rolname = 'ooro_dev'` returns zero, or review and remove any unexpected pre-existing access separately. Confirm network ACLs deny the developer any route to production. Do not claim production denial based only on the local canary or a timeout.

**Prisma.** Retrieve the new developer environment securely into a private file outside the checkout (0600). With the tunnel running, load it in a protected terminal with shell tracing disabled; never print it:

```sh
set +x
set -a
. "$HOME/.config/ooro/developer-development.env"
set +a
pnpm --filter @ooro/api exec prisma generate
pnpm --filter @ooro/api exec tsx --eval \
  'import { PrismaClient } from "@prisma/client"; const p = new PrismaClient(); p.layoutTemplate.findMany().then(rows => console.log({count: rows.length})).finally(() => p.$disconnect())'
unset DATABASE_URL
```

Use Prisma for the allowlisted UI models. General Prisma Studio may try to load denied models. The developer credential cannot run migrations, `db push`, reset, or the full application authentication/billing backend. An operator runs reviewed migrations via `apps/api`, reapplies the dedicated policy and re-verifies permissions; new table access needs an explicit scope review. The bootstrap owner's credential is never handed to the developer.

**DBeaver.** PostgreSQL connection: host `127.0.0.1`, port `15432`, database `ooro_developer`, username `ooro_dev`; obtain the password from the approved vault. Use the external SSH tunnel above, or DBeaver's SSH tunnel with the same account, verified host key and remote destination `127.0.0.1:15432`. Do not enable both tunnels at once. Disable save-password or use the approved OS credential store. TLS is disabled only for the loopback database leg carried inside SSH; any direct private-network connection needs separately configured TLS with certificate/hostname verification. Confirm the three UI fixtures are readable and `SELECT * FROM "User" LIMIT 1` is refused. Avoid database exports and query-result logging.

**API and Android testing.** Database credentials are not API bearer tokens. Use local UI mocks for authentication, KYC and payment flows, or separately issued least-privilege synthetic API sessions on an approved development API. Start with `GET <approved-dev-api>/health/live` and `/health/ready`, then use that environment's documented OpenAPI operations (`openapi/partner-v1.yaml`, `openapi/device-api.yaml`) with a separately provisioned synthetic tenant/device. Verify unauthorized calls fail and tenant scope is enforced; never use production sessions, device identifiers, finance, KYC or MFA data. The isolated UI database alone does not provision API logins or a running API. For Android use the `isolated` variant and an approved development/mock URL; do not install a debug build over a fleet app. No remote API or device test is authorized by this access setup.

**Staging.** Staging access remains disabled until the target and exact view/table/column/tenant allowlist are approved. Prefer a separate staging cluster with a dedicated non-owner login and owner-managed `security_barrier` views projecting only approved non-personal UI fields, with fixed safe tenant predicates. Grant USAGE only on the reviewed view schema and SELECT only on each named view; no underlying table grants, DML, CREATE, TEMP, role memberships or executable security-definer helpers. Do not use `SELECT *` in a view or grant all current/future tables. Inspect view owner privileges, underlying functions and nested views so a view cannot expose sensitive data or cause writes. Review PUBLIC privileges and owner default privileges: PostgreSQL has no per-user DENY overriding PUBLIC or membership grants. If the shared staging cluster leaks access, review the impact on every application principal before a shared REVOKE, or use a separate sanitized staging cluster. `scripts/developer-db/staging-audit.sql` is a read-only administrator inventory of effective database/schema/table/column/sequence/function privileges, reachable roles and future grants; it requires the staging role already to exist. Repeat actual-account SELECT, DML/DDL denial and production-connect tests before handover. No live staging grants are made by the local tooling.

**Rotation and revocation.** Rotate at least every 90 days, on scope changes, or immediately after suspected disclosure: `python3 scripts/developer-db/manage.py rotate`. This generates a new random secret, terminates existing developer database sessions, tests the new password and rejection of the old one, refreshes private files and expiry, and reruns permission checks. Update the approved vault item, invalidate old shares and record receipt; do not send both old and new secrets through chat. Revoke immediately with `python3 scripts/developer-db/manage.py revoke`: NOLOGIN, password removal, CONNECT/table/schema revocation, backend termination and an actual failed reconnect. It retains operator state and the synthetic data for review, removing the developer credential files. Also remove the SSH key/account/private-network ACL and vault access, terminate active SSH tunnels on the approved host, revoke separately issued API sessions, and repeat revocation in staging. Recheck new and existing connections; NOLOGIN or password rotation alone does not terminate existing sessions. Restoring revoked access requires a fresh review, not silently enabling LOGIN.
