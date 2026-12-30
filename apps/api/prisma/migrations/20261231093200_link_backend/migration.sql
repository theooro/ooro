-- CreateTable
CREATE TABLE "LinkProducerKey" (
    "id" UUID NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" UUID NOT NULL,
    "deviceBinding" TEXT NOT NULL,
    "publicSpki" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkProducerKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinkGrant" (
    "id" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "displayId" UUID NOT NULL,
    "phoneKeyId" UUID NOT NULL,
    "screenKeyId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "byteCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinkDelivery" (
    "id" UUID NOT NULL,
    "producerKeyId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "grantId" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "code" TEXT,
    "receipt" TEXT,
    "result" JSONB,
    "leaseUntil" TIMESTAMP(3),
    "leaseToken" UUID,
    "bootId" UUID NOT NULL,
    "sequence" BIGINT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LinkProducerKey_ownerType_ownerId_deviceBinding_revokedAt_idx" ON "LinkProducerKey"("ownerType", "ownerId", "deviceBinding", "revokedAt");

-- CreateIndex
CREATE INDEX "LinkGrant_driverId_expiresAt_idx" ON "LinkGrant"("driverId", "expiresAt");

-- CreateIndex
CREATE INDEX "LinkGrant_displayId_expiresAt_idx" ON "LinkGrant"("displayId", "expiresAt");

-- CreateIndex
CREATE INDEX "LinkDelivery_receivedAt_id_idx" ON "LinkDelivery"("receivedAt", "id");

-- CreateIndex
CREATE INDEX "LinkDelivery_grantId_status_idx" ON "LinkDelivery"("grantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LinkDelivery_producerKeyId_eventId_key" ON "LinkDelivery"("producerKeyId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "LinkDelivery_producerKeyId_bootId_sequence_key" ON "LinkDelivery"("producerKeyId", "bootId", "sequence");

-- AddForeignKey
ALTER TABLE "LinkGrant" ADD CONSTRAINT "LinkGrant_phoneKeyId_fkey" FOREIGN KEY ("phoneKeyId") REFERENCES "LinkProducerKey"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinkGrant" ADD CONSTRAINT "LinkGrant_screenKeyId_fkey" FOREIGN KEY ("screenKeyId") REFERENCES "LinkProducerKey"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinkDelivery" ADD CONSTRAINT "LinkDelivery_producerKeyId_fkey" FOREIGN KEY ("producerKeyId") REFERENCES "LinkProducerKey"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinkDelivery" ADD CONSTRAINT "LinkDelivery_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "LinkGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

