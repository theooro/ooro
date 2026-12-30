-- When each screen was authorized to deliver each campaign. Triggers keep it, so no writer can skip it.
CREATE TABLE "DeliveryAuthorization" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "displayId" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3),
    CONSTRAINT "DeliveryAuthorization_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeliveryAuthorization_displayId_campaignId_idx" ON "DeliveryAuthorization"("displayId", "campaignId");
CREATE UNIQUE INDEX "DeliveryAuthorization_open_key" ON "DeliveryAuthorization"("displayId", "campaignId") WHERE "validUntil" IS NULL;

CREATE FUNCTION ooro_delivering(status text, funding text) RETURNS boolean LANGUAGE sql IMMUTABLE AS
$$ SELECT status = 'ACTIVE' AND funding IN ('INTERNAL_TEST', 'PAID', 'FUNDED') $$;

CREATE FUNCTION ooro_assignment_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_ "DisplayCampaignAssignment";
  live boolean;
  at_ timestamp(3);
BEGIN
  IF TG_OP = 'DELETE' THEN row_ := OLD; ELSE row_ := NEW; END IF;
  -- Waits for a concurrent status change, so the two cannot miss each other.
  SELECT ooro_delivering(c.status, c."commercialFundingStatus") INTO live FROM "Campaign" c WHERE c.id = row_."campaignId" FOR SHARE;
  at_ := clock_timestamp() AT TIME ZONE 'UTC';
  IF TG_OP <> 'DELETE' AND row_.active AND coalesce(live, false) THEN
    INSERT INTO "DeliveryAuthorization" ("displayId", "campaignId", "revision", "validFrom")
      VALUES (row_."displayId", row_."campaignId", row_."offlineQuotaRevision", at_)
      ON CONFLICT ("displayId", "campaignId") WHERE "validUntil" IS NULL DO NOTHING;
  ELSE
    UPDATE "DeliveryAuthorization" SET "validUntil" = at_
      WHERE "displayId" = row_."displayId" AND "campaignId" = row_."campaignId" AND "validUntil" IS NULL;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION ooro_campaign_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE at_ timestamp(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF ooro_delivering(NEW.status, NEW."commercialFundingStatus") THEN
    INSERT INTO "DeliveryAuthorization" ("displayId", "campaignId", "revision", "validFrom")
      SELECT "displayId", "campaignId", "offlineQuotaRevision", at_ FROM "DisplayCampaignAssignment" WHERE "campaignId" = NEW.id AND active
      ON CONFLICT ("displayId", "campaignId") WHERE "validUntil" IS NULL DO NOTHING;
  ELSE
    UPDATE "DeliveryAuthorization" SET "validUntil" = at_ WHERE "campaignId" = NEW.id AND "validUntil" IS NULL;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER ooro_assignment_authorization AFTER INSERT OR UPDATE OF active OR DELETE ON "DisplayCampaignAssignment"
  FOR EACH ROW EXECUTE FUNCTION ooro_assignment_authorization();
CREATE TRIGGER ooro_campaign_authorization AFTER UPDATE OF status, "commercialFundingStatus" ON "Campaign"
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD."commercialFundingStatus" IS DISTINCT FROM NEW."commercialFundingStatus")
  EXECUTE FUNCTION ooro_campaign_authorization();

-- What is delivering at the moment of migration was authorized since it was assigned.
INSERT INTO "DeliveryAuthorization" ("displayId", "campaignId", "revision", "validFrom")
  SELECT a."displayId", a."campaignId", a."offlineQuotaRevision", a."createdAt"
  FROM "DisplayCampaignAssignment" a JOIN "Campaign" c ON c.id = a."campaignId"
  WHERE a.active AND ooro_delivering(c.status, c."commercialFundingStatus");
