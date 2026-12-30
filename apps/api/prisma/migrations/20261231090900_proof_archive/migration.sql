-- One row per archived object. Rows are only ever added: a day that gains late proofs gets a new revision.
CREATE TABLE "ProofArchive" (
    "id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "revision" INTEGER NOT NULL,
    "part" INTEGER NOT NULL,
    "objectKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "proofCount" INTEGER NOT NULL,
    "eventCount" INTEGER NOT NULL,
    "actualSeconds" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "eventsPrunedAt" TIMESTAMP(3),
    "eventsPruned" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ProofArchive_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProofArchive_day_revision_part_key" ON "ProofArchive"("day", "revision", "part");

CREATE TABLE "ProofHourlyAggregate" (
    "hour" TIMESTAMP(3) NOT NULL,
    "displayId" UUID NOT NULL,
    "campaignId" TEXT NOT NULL,
    "creativeId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "plays" INTEGER NOT NULL,
    "completed" INTEGER NOT NULL,
    "actualSeconds" BIGINT NOT NULL,
    CONSTRAINT "ProofHourlyAggregate_pkey" PRIMARY KEY ("hour", "displayId", "campaignId", "creativeId", "status")
);
CREATE INDEX "ProofHourlyAggregate_campaignId_hour_idx" ON "ProofHourlyAggregate"("campaignId", "hour");

-- Days are UTC, as playbackStartedAt is stored.
CREATE VIEW "ProofDailyAggregate" AS
  SELECT "hour"::date AS "day", "displayId", "campaignId", "creativeId", "status",
         sum("plays")::bigint AS "plays", sum("completed")::bigint AS "completed", sum("actualSeconds")::bigint AS "actualSeconds"
  FROM "ProofHourlyAggregate" GROUP BY 1, 2, 3, 4, 5;
