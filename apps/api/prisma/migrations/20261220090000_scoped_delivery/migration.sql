-- AlterTable
ALTER TABLE "Ride" ADD COLUMN     "manualRequestId" UUID,
ADD COLUMN     "shiftId" UUID;

-- AlterTable
ALTER TABLE "RideLocation" ADD COLUMN     "sampleId" UUID;

-- CreateTable
CREATE TABLE "DriverAccess" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "displayId" UUID NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "DriverAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriverShift" (
    "id" UUID NOT NULL,
    "accessId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "displayId" UUID NOT NULL,
    "organizationId" UUID,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "DriverShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmbApplication" (
    "accountId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "business" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmbApplication_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "RadiusBooking" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "creativeId" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "budgetPaise" BIGINT NOT NULL,
    "spentPaise" BIGINT NOT NULL DEFAULT 0,
    "pricePaise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RadiusBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RadiusPermit" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "displayId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "fixId" UUID NOT NULL,
    "pricePaise" INTEGER NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "eventId" UUID,
    "completedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "completionFixId" UUID,

    CONSTRAINT "RadiusPermit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DriverAccess_driverId_revokedAt_idx" ON "DriverAccess"("driverId", "revokedAt");

-- CreateIndex
CREATE INDEX "DriverShift_displayId_startedAt_idx" ON "DriverShift"("displayId", "startedAt");

-- CreateIndex
CREATE INDEX "RadiusBooking_status_startsAt_idx" ON "RadiusBooking"("status", "startsAt");

-- CreateIndex
CREATE INDEX "RadiusBooking_accountId_idx" ON "RadiusBooking"("accountId");

-- CreateIndex
CREATE INDEX "RadiusPermit_accountId_expiresAt_idx" ON "RadiusPermit"("accountId", "expiresAt");

-- CreateIndex
CREATE INDEX "RadiusPermit_bookingId_completedAt_idx" ON "RadiusPermit"("bookingId", "completedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RadiusPermit_displayId_requestId_key" ON "RadiusPermit"("displayId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "RadiusPermit_displayId_eventId_key" ON "RadiusPermit"("displayId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "Ride_manualRequestId_key" ON "Ride"("manualRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "RideLocation_rideId_sampleId_key" ON "RideLocation"("rideId", "sampleId");

CREATE UNIQUE INDEX active_vehicle ON "DriverShift" ("vehicleId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX active_driver ON "DriverShift" ("driverId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX active_display ON "DriverShift" ("displayId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX active_access ON "DriverAccess" ("driverId","displayId","vehicleId") WHERE "revokedAt" IS NULL;
CREATE UNIQUE INDEX active_manual_ride ON "Ride" ("shiftId") WHERE "completedAt" IS NULL;

CREATE TABLE "PassengerAction" (
 "id" UUID PRIMARY KEY,
 "tokenHash" TEXT NOT NULL UNIQUE,
 "shiftId" UUID NOT NULL REFERENCES "DriverShift"("id"),
 "action" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "submittedAt" TIMESTAMP(3),
 "description" TEXT,
 "contact" TEXT,
 "status" TEXT NOT NULL DEFAULT 'ISSUED'
);
CREATE INDEX "PassengerAction_shiftId_createdAt_idx" ON "PassengerAction" ("shiftId","createdAt");
CREATE INDEX "PassengerAction_status_submittedAt_idx" ON "PassengerAction" ("status","submittedAt");

-- Invalidate grants even when an older pairing endpoint performs the change.
CREATE FUNCTION end_display_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "DriverAccess" SET "revokedAt" = CURRENT_TIMESTAMP
 WHERE "displayId" = OLD.id AND "revokedAt" IS NULL;
 UPDATE "Ride" SET "state"='CANCELLED',"completedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP
 WHERE "completedAt" IS NULL AND "shiftId" IN
 (SELECT id FROM "DriverShift" WHERE "displayId"=OLD.id AND "endedAt" IS NULL);
 UPDATE "DriverShift" SET "endedAt"=CURRENT_TIMESTAMP
 WHERE "displayId"=OLD.id AND "endedAt" IS NULL;
 UPDATE "DisplayCommand" SET "status"='CANCELLED'
 WHERE "displayId"=OLD.id AND "commandType"='TEMPORARY_DIM'
 AND "status" IN ('QUEUED','DELIVERED','RECEIVED','PROCESSING');
 RETURN NEW;
END;
$$;
CREATE TRIGGER invalidate_display_assignment AFTER UPDATE OF "vehicleId","deviceTokenHash" ON "Display"
FOR EACH ROW WHEN (OLD."vehicleId" IS DISTINCT FROM NEW."vehicleId" OR OLD."deviceTokenHash" IS DISTINCT FROM NEW."deviceTokenHash")
EXECUTE FUNCTION end_display_assignment();
