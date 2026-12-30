-- Only for a database on which 20261231091100_money_workflow cannot apply because of duplicates.
-- Does what that migration does, except that the two unique indexes leave out the later copy of each
-- duplicate by id. No ledger or payout row is deleted or altered. Afterwards:
--   prisma migrate resolve --applied 20261231091100_money_workflow && prisma migrate deploy
-- See docs/ARCHITECTURE.md, "Duplicate ride earnings", before running it.
BEGIN;

ALTER TABLE "PayoutMethod" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "PayoutMethod" ADD COLUMN "reviewedBy" UUID;
ALTER TABLE "PayoutMethod" ADD COLUMN "reviewedAt" TIMESTAMP(3);
UPDATE "PayoutMethod" SET "status" = 'VERIFIED' WHERE "verified";

LOCK TABLE "EarningEntry", "Payout" IN SHARE MODE;
DO $$
DECLARE copies text;
BEGIN
  SELECT string_agg(quote_literal(id), ', ') INTO copies FROM (
    SELECT id, row_number() OVER (PARTITION BY "rideId" ORDER BY "createdAt", id) AS copy
    FROM "EarningEntry" WHERE type = 'AD_EARNING' AND "rideId" IS NOT NULL) ranked WHERE copy > 1;
  EXECUTE 'CREATE UNIQUE INDEX "EarningEntry_ride_ad_earning_key" ON "EarningEntry"("rideId") WHERE "type" = ''AD_EARNING'' AND "rideId" IS NOT NULL'
    || coalesce(' AND id NOT IN (' || copies || ')', '');

  SELECT string_agg(quote_literal(id), ', ') INTO copies FROM (
    SELECT id, row_number() OVER (PARTITION BY "providerRef" ORDER BY "createdAt", id) AS copy
    FROM "Payout" WHERE "providerRef" IS NOT NULL) ranked WHERE copy > 1;
  EXECUTE 'CREATE UNIQUE INDEX "Payout_providerRef_key" ON "Payout"("providerRef") WHERE "providerRef" IS NOT NULL'
    || coalesce(' AND id NOT IN (' || copies || ')', '');
END $$;

COMMIT;
