-- OORO Link: device signing keys, pair grants, the deduplication ledger and transport counters.
-- Additive only.
CREATE TABLE "LinkDeviceKey" (
  "id" UUID NOT NULL,
  "ownerKind" TEXT NOT NULL,
  "ownerId" UUID NOT NULL,
  "publicKey" TEXT NOT NULL,
  "credentialHash" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  CONSTRAINT "LinkDeviceKey_pkey" PRIMARY KEY ("id")
);
-- One key is never shared between two owners.
CREATE UNIQUE INDEX "LinkDeviceKey_publicKey_key" ON "LinkDeviceKey"("publicKey");
CREATE INDEX "LinkDeviceKey_ownerKind_ownerId_idx" ON "LinkDeviceKey"("ownerKind", "ownerId");
CREATE UNIQUE INDEX "LinkDeviceKey_one_active" ON "LinkDeviceKey"("ownerKind", "ownerId") WHERE "revokedAt" IS NULL;

CREATE TABLE "LinkGrant" (
  "id" UUID NOT NULL,
  "shiftId" UUID NOT NULL,
  "displayId" UUID NOT NULL,
  "driverId" UUID NOT NULL,
  "screenKeyId" UUID NOT NULL,
  "driverKeyId" UUID NOT NULL,
  "screenCredentialHash" TEXT NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  "relayedMessages" INTEGER NOT NULL DEFAULT 0,
  "relayedBytes" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "LinkGrant_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LinkGrant_shiftId_expiresAt_idx" ON "LinkGrant"("shiftId", "expiresAt");

CREATE TABLE "LinkMessage" (
  "producerKind" TEXT NOT NULL,
  "producerId" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "messageType" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "code" TEXT,
  "receipt" TEXT NOT NULL,
  "grantId" UUID,
  "observedAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL,
  "directSeenAt" TIMESTAMP(3),
  "relaySeenAt" TIMESTAMP(3),
  CONSTRAINT "LinkMessage_pkey" PRIMARY KEY ("producerKind", "producerId", "eventId")
);
CREATE INDEX "LinkMessage_producerKind_producerId_receivedAt_idx" ON "LinkMessage"("producerKind", "producerId", "receivedAt");

CREATE TABLE "LinkContact" (
  "producerKind" TEXT NOT NULL,
  "producerId" UUID NOT NULL,
  "lastDirectAt" TIMESTAMP(3),
  "lastRelayedAt" TIMESTAMP(3),
  "queueDepth" INTEGER,
  "oldestQueuedAt" TIMESTAMP(3),
  CONSTRAINT "LinkContact_pkey" PRIMARY KEY ("producerKind", "producerId")
);

CREATE TABLE "LinkReject" (
  "day" DATE NOT NULL,
  "scopeId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "LinkReject_pkey" PRIMARY KEY ("day", "scopeId", "reason")
);
