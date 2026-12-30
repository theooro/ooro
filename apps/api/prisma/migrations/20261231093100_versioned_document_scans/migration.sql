-- Additive metadata only: existing documents and financial records are not changed.
ALTER TABLE "KycDocument"
  ADD COLUMN "storageBucket" TEXT,
  ADD COLUMN "storageVersionId" TEXT,
  ADD COLUMN "contentSha256" TEXT,
  ADD COLUMN "contentType" TEXT,
  ADD COLUMN "sizeBytes" INTEGER,
  ADD COLUMN "scanProvider" TEXT,
  ADD COLUMN "formatValidated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "scanCheckedAt" TIMESTAMP(3);
CREATE INDEX "KycDocument_scanProvider_scanStatus_submittedAt_idx"
  ON "KycDocument"("scanProvider", "scanStatus", "submittedAt");
