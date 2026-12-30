CREATE TABLE "ScreenOsConfiguration" (
 "displayId" UUID PRIMARY KEY REFERENCES "Display"("id") ON DELETE CASCADE,
 "widgets" JSONB NOT NULL DEFAULT '[]',
 "technicianSecretCiphertext" TEXT,
 "technicianRecovery" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 "technicianUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 "revision" INTEGER NOT NULL DEFAULT 0,
 "updatesPaused" BOOLEAN NOT NULL DEFAULT false,
 "maintenanceWindowStart" TIMESTAMP(3),
 "maintenanceWindowEnd" TIMESTAMP(3),
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "WidgetSource" (
 "id" UUID PRIMARY KEY,
 "name" TEXT NOT NULL,
 "sourceUrl" TEXT NOT NULL,
 "permittedTypes" TEXT[] NOT NULL,
 "approvalEvidence" TEXT NOT NULL,
 "approvedBy" UUID NOT NULL,
 "revokedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL
);

ALTER TABLE "DisplayHeartbeat" ADD COLUMN "widthPx" INTEGER, ADD COLUMN "heightPx" INTEGER, ADD COLUMN "densityDpi" INTEGER, ADD COLUMN "orientation" TEXT;
