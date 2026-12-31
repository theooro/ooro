CREATE TABLE "LinkLocationLease" (
    "displayId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "assignmentEpoch" UUID NOT NULL,
    "producerKeyId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyM" DOUBLE PRECISION NOT NULL,
    "speedMps" DOUBLE PRECISION,
    "bearingDegrees" DOUBLE PRECISION,
    "source" TEXT NOT NULL,
    "sourceSequence" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LinkLocationLease_pkey" PRIMARY KEY ("displayId")
);
CREATE INDEX "LinkLocationLease_expiresAt_idx" ON "LinkLocationLease"("expiresAt");
CREATE INDEX "LinkLocationLease_driverId_shiftId_idx" ON "LinkLocationLease"("driverId", "shiftId");
ALTER TABLE "LinkLocationLease" ADD CONSTRAINT "LinkLocationLease_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "Display"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LinkLocationLease" ADD CONSTRAINT "LinkLocationLease_producerKeyId_fkey" FOREIGN KEY ("producerKeyId") REFERENCES "LinkProducerKey"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
