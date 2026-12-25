# PostgreSQL guest order consolidation

## Runtime routes

| Method and path | Contract | Storage / payment behavior |
| --- | --- | --- |
| `GET /api/public/campaign-packages` | List active packages | No order persistence |
| `POST /api/public/campaign-orders` | Validate a campaign request and return the legacy response fields, order number, status and contact message; amount remains in paise, provider identifiers are null | Creates a `GuestCampaignOrder` in PostgreSQL with `CREATED`; never contacts Razorpay |
| `POST /api/public/campaign-orders/verify` | Retired checkout verification | Always returns 410 `PAYMENT_PROCESSING_RETIRED` in the pre-handler |
| `GET /api/public/campaign-orders/:orderNumber` | Secure order details | Requires matching receipt access token hash |
| `GET /api/public/campaign-orders/:orderNumber/receipt` | Secure historical PDF receipt | Requires matching token and `PAID`/`FULFILLED` status |
| `GET /api/admin/orders` and `GET /api/admin/orders/:orderNumber` | Admin commercial visibility | Existing role and finance-read checks; PostgreSQL |
| `POST /api/admin/orders/:orderNumber/create-campaign` | Fulfill paid order | Existing admin/operations role and paid-state check; PostgreSQL |
| `POST /api/webhooks/razorpay` | Signed captured/failed payment reconciliation | Kept active because outstanding obligations were not confirmed; event dedupe and order updates use PostgreSQL |
| `POST /api/v1/webhooks/radius`, `POST /api/v1/radius/recharge` | Radius balance recharge and reconciliation | Separate active payment product; preserved |

Guest checkout verification is blocked before its old handler. The campaign
request path is payment-free. Razorpay webhook credentials and endpoint status
must remain operational until Finance confirms that no outstanding guest
payments, refunds, disputes, or delayed webhook deliveries remain. Do not
disable the webhook based only on checkout retirement.

## Existing PostgreSQL model mapping

The existing `GuestCampaignOrder` model is reused. Mongoose `orderNumber`,
`name`, `email`, `phone`, and `amount` map to PostgreSQL
`publicOrderNumber`, `customerName`, `customerEmail`, `customerPhone`, and
`total` (also `subtotal`; guest package price has no separate tax). Campaign
details, Razorpay ids, payment timestamp, receipt number/token hash, delivery
state, campaign id and timestamps already exist. PostgreSQL additionally
stores payment-resolution, refund, hold and ownership fields. `legacyId` and
`idempotencyKey` are the only added nullable unique text fields: the first
preserves Mongo ObjectIds without changing the UUID primary key; the second
stores an optional request `Idempotency-Key` and checks request fields so
retries return the same order while changed payloads receive 409.
Mongoose phone/business
indexes are not all duplicated because admin search uses the existing
customer email/status indexes and package data is retained as a snapshot.

## Historical reconciliation

The isolated utility is `apps/api/scripts/reconcile-guest-orders.ts`. It reads
an operator-provided JSON export and never connects to MongoDB. Dry-run is the
default. It reports source/destination counts, duplicate legacy ids and order
numbers, missing ids, malformed source records, conflicts in all mapped fields,
and exact financial totals per currency. Guest order major-unit columns use
PostgreSQL `DECIMAL(20,6)`: existing whole-rupee values convert without change,
while fractional source values remain exact. API paise conversions use integer
minor units. Import requires both
`--execute` and `--authorize-import=<approved-change-id>`, is transactional,
and retains Mongo `_id` in `legacyId`. Existing `legacyId` and order number
checks make repeated imports idempotent; conflicting records stop the import.

Before production import:

1. Take and retain a verified MongoDB backup/export and a PostgreSQL backup.
2. Obtain read-only source access and record export time, query/filter and
   counts. No source export is currently present in this repository.
3. Run dry-run against a PostgreSQL clone and review every conflict and each
   currency total with Finance.
4. Approve an explicit change id; execute once against the intended target,
   save the JSON report, then rerun dry-run and verify zero missing records,
   zero conflicts and matching totals.
5. Roll back by restoring the pre-import PostgreSQL backup, or by deleting
   only rows whose `legacyId` appears in the approved import manifest after
   confirming no dependent campaign or finance records were created. Never
   delete MongoDB history as part of this process.

Historical MongoDB source availability, backup integrity and production
reconciliation are deployment blockers. Migration is not claimed complete.

## Runtime and deployment

The API has no MongoDB runtime dependency or `MONGODB_URI` validation. The
standalone API can bind without MongoDB; operational requests still require
PostgreSQL. Apply Prisma migrations before deploying the API image. Remove any
obsolete Mongo environment secret from Docker/Coolify runtime configuration.
Keep secrets in the deployment secret manager and use the normal reviewed
image rollout; this worktree has not changed or deployed Coolify.

Cloudflare R2 remains the object store through the existing S3-compatible
asset adapter. Asset metadata, ownership, creative and campaign relations stay
in PostgreSQL. No asset URL or metadata contract is changed; creative upload,
campaign media and Screen Player download paths remain on their existing
contracts.

## Audit snapshot

At the base checkpoint the requested inventory was 52 advisories (3 critical,
19 high, 25 moderate, 5 low). The current pnpm production-tree audit after
MongoDB dependency removal and compatible patches reports 0 critical, 0 high,
0 moderate and 0 low. Re-run `pnpm audit --prod` at release time because the
registry advisory set changes. One audit run between updates reported a low
Fastify advisory; Fastify was advanced to the current compatible patched 5.x
release afterward.

On 2026-12-25, `pnpm audit --prod` reported zero advisories. The full workspace
audit initially reported 13 development-tree advisories (4 high, 9 moderate).
Compatible overrides for `brace-expansion`, `semver` and
`postcss-selector-parser` reduced that result to 3 moderate advisories. The
remaining findings are `csv-parse` 5.x in the local India data import script,
and two `minimatch` advisories affecting the ESLint TypeScript parser's 10.x
dependency. Their patched releases require major dependency upgrades that are
not covered by the current compatibility validation. These packages are absent
from the production graph; the all-dependency audit is still not clean and
must be revisited before changing the toolchain.
