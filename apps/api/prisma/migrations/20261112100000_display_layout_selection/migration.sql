ALTER TABLE "DisplayZoneConfig"
  ADD COLUMN "layoutType" TEXT NOT NULL DEFAULT 'V3_SPONSORED';

-- Preserve legacy rows whose geometry differs from the old hard-coded default.
-- Rows that only stored the old 67/86/47 default have no explicit custom layout
-- choice and should move to V3 like unsaved displays.
UPDATE "DisplayZoneConfig"
SET "layoutType" = 'AD_NAV_OFFER', "layoutContractVersion" = 1
WHERE "primaryWidthPercent" <> 67 OR "adHeightPercent" <> 86 OR "qrHeightPercent" <> 47;
UPDATE "DisplayZoneConfig"
SET "primaryWidthPercent" = 80, "adHeightPercent" = 85, "qrHeightPercent" = 50
WHERE "layoutType" = 'V3_SPONSORED'
  AND "primaryWidthPercent" = 67 AND "adHeightPercent" = 86 AND "qrHeightPercent" = 47;
UPDATE "DisplayZoneConfig"
SET "layoutContractVersion" = 3
WHERE "layoutType" = 'V3_SPONSORED';

ALTER TABLE "DisplayZoneConfig"
  ALTER COLUMN "primaryWidthPercent" SET DEFAULT 80,
  ALTER COLUMN "adHeightPercent" SET DEFAULT 85,
  ALTER COLUMN "qrHeightPercent" SET DEFAULT 50;
