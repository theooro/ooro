# Coolify staging release procedure (operator runbook)

This runbook prepares staging only. Run it after the dedicated integration
branch passes its release checks. No command here targets production.

## Required service settings

- API service: build from `Dockerfile.api`, port `8080`, retain the existing
  Traefik/API domain mapping. Set `NODE_ENV=production`, `DATABASE_URL`,
  `JWT_SECRET`, OTP delivery settings, email provider settings, private
  document storage settings, and the existing asset storage variables.
- PostgreSQL: isolated staging database and role, reachable only by the API
  service and authorized operators. Do not reuse production credentials or
  database. Do not provision MongoDB.
- R2: keep the existing S3-compatible Cloudflare R2 endpoint and `auto` region.
  Configure the asset `ASSET_S3_BUCKET`, `ASSET_S3_REGION`,
  `ASSET_S3_ENDPOINT`, `ASSET_S3_ACCESS_KEY_ID` and
  `ASSET_S3_SECRET_ACCESS_KEY` variables. Configure private documents with
  `DOCUMENT_STORAGE_MODE=s3` and `DOCUMENT_STORAGE_BUCKET`,
  `DOCUMENT_STORAGE_REGION`, `DOCUMENT_STORAGE_ENDPOINT`,
  `DOCUMENT_STORAGE_ACCESS_KEY_ID` and `DOCUMENT_STORAGE_SECRET_ACCESS_KEY`.
  Configure DeviceOS packages with `DEVICEOS_S3_BUCKET`,
  `DEVICEOS_S3_REGION`, `DEVICEOS_S3_ENDPOINT`,
  `DEVICEOS_S3_ACCESS_KEY_ID`, `DEVICEOS_S3_SECRET_ACCESS_KEY` and the
  existing `DEVICEOS_DOWNLOAD_BASE_URL`. Keep all values in Coolify secret
  storage; do not print them in deployment logs.
- Public web/API configuration: keep the web service proxy pointed to the
  staging API service. Preserve `api.theooro.com` for production; use the
  approved staging API hostname and staging Cloudflare DNS record for this
  release. Do not repoint production DNS.
- Razorpay: keep the current signed webhook endpoint and secret available for
  outstanding reconciliation. Guest campaign requests do not create payment
  orders. Keep Radius recharge/payment settings unchanged.

## Deployment order

1. Confirm the target is the staging Coolify project and the database hostname
   resolves to its isolated staging PostgreSQL service. Check TLS/private
   routing and confirm the API role has only staging database access.
2. Take a PostgreSQL backup and record the backup identifier, retention and
   restore operator. Verify a restore to a disposable database before using
   this release procedure for data migration.
3. Deploy the reviewed API image. Its container health check uses
   `/health/ready`, which requires PostgreSQL. `/health/live` checks process
   liveness only. Confirm Traefik routes the staging API hostname to port 8080
   and that HTTPS is valid at Cloudflare and the origin.
4. Run `pnpm --filter @ooro/api exec prisma migrate deploy --schema
   prisma/schema.prisma` once as a release job using the same staging
   `DATABASE_URL`. Confirm all migrations finish before routing normal traffic.
   The monetary migration converts previous integer rupees to `DECIMAL(20,6)`
   exactly; do not replace it with `db push` in a shared environment.
5. Deploy the web service from the same reviewed integration SHA, keeping its
   API proxy aimed at staging. Verify staging DNS, TLS, CORS and Traefik
   routing without changing `api.theooro.com`.
6. Check `/health/live` and `/health/ready`, then run guest request, receipt,
   admin authorization, R2 signed upload/download, Screen Player media,
   DeviceOS compatibility and Razorpay webhook tests with staging fixtures.
7. Review API logs for database errors and verify no secrets, database URL,
   receipt tokens, or signed storage URLs appear. Save the deployed SHA,
   migration result, health results, test summary and backup id.

## Historical orders and payment obligations

No historical MongoDB export or production reconciliation is included in this
release. Before any historical import, an authorized operator must create a
read-only export, validate the Mongo backup, run the migration utility dry-run
against a PostgreSQL clone, resolve every conflict and currency total with
Finance, and approve a change id. The source is never deleted by the utility.

Finance must confirm pending captures, delayed webhooks, refunds and disputes
before anyone retires the legacy Razorpay webhook or removes its secret.
Unknown or mismatched captured payments remain visible as reconciliation
events/manual-review records and must be resolved through approved finance
operations. Do not manually mark new requests paid without an approved
payment/invoice confirmation procedure.

## Rollback

For an application regression, stop routing staging traffic to the new web/API
image and redeploy the prior reviewed staging image. Keep the database backup
and migration evidence. The new Decimal conversion is widening and preserves
integer values, but do not attempt a down migration that converts fractional
orders back to integers. If a database restore is necessary, restore the
pre-release backup to an isolated database, verify it, and point staging only
to that restored database. Retain the failed database for investigation until
the operator and Finance sign off. Never restore a staging backup over
production, and never delete historical MongoDB records as rollback.
