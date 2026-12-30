ALTER TABLE "ProofArchive" ADD COLUMN "proofsPrunedAt" TIMESTAMP(3);
ALTER TABLE "ProofArchive" ADD COLUMN "proofsPruned" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "ProofRollup" (
    "day" TIMESTAMP(3) NOT NULL,
    "displayId" UUID NOT NULL,
    "campaignId" TEXT NOT NULL,
    "creativeId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "completed" BOOLEAN NOT NULL,
    "plays" INTEGER NOT NULL,
    "actualSeconds" BIGINT NOT NULL,
    "lastStartedAt" TIMESTAMP(3) NOT NULL,
    "lastEndedAt" TIMESTAMP(3),
    CONSTRAINT "ProofRollup_pkey" PRIMARY KEY ("day", "displayId", "campaignId", "creativeId", "status", "completed")
);
CREATE INDEX "ProofRollup_campaignId_status_idx" ON "ProofRollup"("campaignId", "status");
CREATE INDEX "ProofRollup_displayId_idx" ON "ProofRollup"("displayId");
CREATE TABLE "ArchivedProofKey" (
    "key" UUID NOT NULL,
    CONSTRAINT "ArchivedProofKey_pkey" PRIMARY KEY ("key")
);
