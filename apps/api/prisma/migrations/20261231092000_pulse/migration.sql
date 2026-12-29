-- CreateTable
CREATE TABLE "PulseSession" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "dutySessionId" UUID NOT NULL,
    "shiftId" UUID,
    "assignmentKey" TEXT NOT NULL,
    "vehicleId" UUID,
    "displayId" UUID,
    "organizationId" UUID,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "dirty" BOOLEAN NOT NULL DEFAULT true,
    "samplesPurgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PulseSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PulseBatch" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "producerId" TEXT NOT NULL,
    "producerType" TEXT NOT NULL,
    "via" TEXT NOT NULL,
    "results" JSONB NOT NULL,
    "complete" BOOLEAN NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PulseBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PulseSample" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clockOffsetMs" INTEGER NOT NULL DEFAULT 0,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyM" DOUBLE PRECISION NOT NULL,
    "speedMps" DOUBLE PRECISION,
    "speedAccuracyMps" DOUBLE PRECISION,
    "bearingDeg" DOUBLE PRECISION,
    "qualityFlags" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "PulseSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PulseTripSummary" (
    "sessionId" UUID NOT NULL,
    "algorithmVersion" TEXT NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "final" BOOLEAN NOT NULL,
    "durationSeconds" DOUBLE PRECISION NOT NULL,
    "coveredSeconds" DOUBLE PRECISION NOT NULL,
    "coverage" DOUBLE PRECISION NOT NULL,
    "sampleCount" INTEGER NOT NULL,
    "usableCount" INTEGER NOT NULL,
    "distanceMeters" DOUBLE PRECISION,
    "medianSpeedMps" DOUBLE PRECISION,
    "p85SpeedMps" DOUBLE PRECISION,
    "accelerations" INTEGER,
    "brakings" INTEGER,
    "turns" INTEGER,
    "eventSeconds" DOUBLE PRECISION NOT NULL,
    "confidence" TEXT NOT NULL,
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "PulseTripSummary_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE INDEX "PulseSession_driverId_startedAt_idx" ON "PulseSession"("driverId", "startedAt");

-- CreateIndex
CREATE INDEX "PulseSession_startedAt_id_idx" ON "PulseSession"("startedAt", "id");

-- CreateIndex
CREATE INDEX "PulseSession_vehicleId_startedAt_idx" ON "PulseSession"("vehicleId", "startedAt");

-- CreateIndex
CREATE INDEX "PulseSession_organizationId_startedAt_idx" ON "PulseSession"("organizationId", "startedAt");

-- CreateIndex
CREATE INDEX "PulseSession_dirty_idx" ON "PulseSession"("dirty");

-- CreateIndex
CREATE UNIQUE INDEX "PulseSession_dutySessionId_assignmentKey_key" ON "PulseSession"("dutySessionId", "assignmentKey");

-- CreateIndex
CREATE INDEX "PulseBatch_sessionId_idx" ON "PulseBatch"("sessionId");

-- CreateIndex
CREATE INDEX "PulseBatch_receivedAt_idx" ON "PulseBatch"("receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PulseBatch_driverId_batchId_key" ON "PulseBatch"("driverId", "batchId");

-- CreateIndex
CREATE INDEX "PulseSample_sessionId_observedAt_idx" ON "PulseSample"("sessionId", "observedAt");

-- CreateIndex
CREATE INDEX "PulseSample_observedAt_idx" ON "PulseSample"("observedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PulseSample_driverId_eventId_key" ON "PulseSample"("driverId", "eventId");

-- AddForeignKey
ALTER TABLE "PulseSession" ADD CONSTRAINT "PulseSession_dutySessionId_fkey" FOREIGN KEY ("dutySessionId") REFERENCES "DutySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PulseBatch" ADD CONSTRAINT "PulseBatch_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PulseSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PulseSample" ADD CONSTRAINT "PulseSample_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PulseSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PulseTripSummary" ADD CONSTRAINT "PulseTripSummary_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PulseSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Spatial column and index only where PostGIS can be installed. Plain PostgreSQL keeps latitude and
-- longitude alone, and nothing in the application reads "geog". The column is generated, so there is
-- nothing to keep in step. The type is named with its schema because this migration may run in a
-- schema whose search_path does not include the one the extension lives in.
DO $$
DECLARE
  home text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    RAISE NOTICE 'PostGIS is not available; PulseSample is stored without a geography column';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS postgis;
  SELECT n.nspname INTO home FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'postgis';
  EXECUTE format(
    'ALTER TABLE "PulseSample" ADD COLUMN "geog" %1$I.geography(Point, 4326) GENERATED ALWAYS AS (%1$I.ST_SetSRID(%1$I.ST_MakePoint("longitude", "latitude"), 4326)::%1$I.geography) STORED',
    home);
  EXECUTE format('CREATE INDEX "PulseSample_geog_idx" ON "PulseSample" USING GIST ("geog")');
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'No permission to install PostGIS; PulseSample is stored without a geography column';
END $$;
