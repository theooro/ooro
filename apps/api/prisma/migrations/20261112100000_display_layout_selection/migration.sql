-- Tag the existing layout without silently changing installed fleet geometry.
ALTER TABLE "DisplayZoneConfig"
  ADD COLUMN "layoutType" TEXT NOT NULL DEFAULT 'AD_NAV_OFFER';

UPDATE "DisplayZoneConfig"
SET "layoutType" = 'V3_SPONSORED'
WHERE "layoutContractVersion" >= 3;
