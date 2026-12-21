-- CreateTable
CREATE TABLE "PartnerLocationGrant" (
    "id" UUID NOT NULL,
    "partner" TEXT NOT NULL,
    "shiftId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "fields" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastReadAt" TIMESTAMP(3),

    CONSTRAINT "PartnerLocationGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerLocationGrant_tokenHash_key" ON "PartnerLocationGrant"("tokenHash");

-- CreateIndex
CREATE INDEX "PartnerLocationGrant_shiftId_expiresAt_idx" ON "PartnerLocationGrant"("shiftId", "expiresAt");

