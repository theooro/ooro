ALTER TABLE "PayoutMethod" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "PayoutMethod" ADD COLUMN "reviewedBy" UUID;
ALTER TABLE "PayoutMethod" ADD COLUMN "reviewedAt" TIMESTAMP(3);
UPDATE "PayoutMethod" SET "status" = 'VERIFIED' WHERE "verified";
-- One ride earns once, whatever code writes the entry. Check for existing duplicates before migrating.
CREATE UNIQUE INDEX "EarningEntry_ride_ad_earning_key" ON "EarningEntry"("rideId") WHERE "type" = 'AD_EARNING' AND "rideId" IS NOT NULL;
CREATE UNIQUE INDEX "Payout_providerRef_key" ON "Payout"("providerRef") WHERE "providerRef" IS NOT NULL;
