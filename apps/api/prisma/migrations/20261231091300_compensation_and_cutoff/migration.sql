CREATE TABLE "CompensationPlan" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "rules" JSONB NOT NULL,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedBy" UUID,
    "approvedAt" TIMESTAMP(3),
    CONSTRAINT "CompensationPlan_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "DriverCompensation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "driverId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveUntil" TIMESTAMP(3),
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DriverCompensation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DriverCompensation_driverId_effectiveFrom_idx" ON "DriverCompensation"("driverId", "effectiveFrom");

ALTER TABLE "EarningEntry" ADD COLUMN "dutySessionId" UUID;
ALTER TABLE "EarningEntry" ADD COLUMN "planId" UUID;
ALTER TABLE "EarningEntry" ADD COLUMN "sourceKey" TEXT;
ALTER TABLE "EarningEntry" ADD COLUMN "workedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "EarningEntry_sourceKey_key" ON "EarningEntry"("sourceKey");

-- The campaign's dates as they stood while each window was open, so a later change of date
-- cannot reach back and refuse playback that was authorized when it happened.
ALTER TABLE "DeliveryAuthorization" ADD COLUMN "campaignStartsAt" TIMESTAMP(3);
ALTER TABLE "DeliveryAuthorization" ADD COLUMN "campaignEndsAt" TIMESTAMP(3);
UPDATE "DeliveryAuthorization" a SET "campaignStartsAt" = c."startsAt", "campaignEndsAt" = c."endsAt" FROM "Campaign" c WHERE c.id = a."campaignId" AND a."validUntil" IS NULL;

CREATE FUNCTION ooro_window_dates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT c."startsAt", c."endsAt" INTO NEW."campaignStartsAt", NEW."campaignEndsAt" FROM "Campaign" c WHERE c.id = NEW."campaignId";
  RETURN NEW;
END $$;
CREATE TRIGGER ooro_window_dates BEFORE INSERT ON "DeliveryAuthorization" FOR EACH ROW EXECUTE FUNCTION ooro_window_dates();

-- A change of dates closes the open windows and opens new ones carrying the new dates.
CREATE FUNCTION ooro_campaign_dates() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE at_ timestamp(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  WITH closed AS (
    UPDATE "DeliveryAuthorization" SET "validUntil" = at_ WHERE "campaignId" = NEW.id AND "validUntil" IS NULL RETURNING "displayId", "campaignId", "revision"
  )
  INSERT INTO "DeliveryAuthorization" ("displayId", "campaignId", "revision", "validFrom")
    SELECT "displayId", "campaignId", "revision", at_ FROM closed;
  RETURN NULL;
END $$;
-- Named to run after the status trigger, which fires first in alphabetical order.
CREATE TRIGGER ooro_campaign_dates AFTER UPDATE OF "startsAt", "endsAt" ON "Campaign"
  FOR EACH ROW WHEN (OLD."startsAt" IS DISTINCT FROM NEW."startsAt" OR OLD."endsAt" IS DISTINCT FROM NEW."endsAt")
  EXECUTE FUNCTION ooro_campaign_dates();
