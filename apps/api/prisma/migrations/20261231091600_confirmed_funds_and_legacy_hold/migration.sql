-- An advertiser payment is money only once a second person has reconciled it.
CREATE TABLE "PaymentRequest" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaignId" UUID NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "reference" TEXT NOT NULL,
    "note" TEXT,
    "override" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" UUID,
    "decidedAt" TIMESTAMP(3),
    CONSTRAINT "PaymentRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PaymentRequest_two_people" CHECK ("status" <> 'CONFIRMED' OR "decidedBy" <> "requestedBy")
);
CREATE UNIQUE INDEX "PaymentRequest_pending_reference_key" ON "PaymentRequest"("reference") WHERE "status" = 'PENDING';
CREATE INDEX "PaymentRequest_status_createdAt_idx" ON "PaymentRequest"("status", "createdAt");

-- Pay worked out at the old, unapproved rate and not yet paid is held for reconciliation by hand.
-- Amounts are left as they were. A payout already made covers the oldest released earnings first;
-- anything it does not cover completely is held.
WITH released AS (
  SELECT id, "driverId", "type", sum("amountMinor") OVER (PARTITION BY "driverId" ORDER BY "createdAt", id) AS running
  FROM "EarningEntry" WHERE "status" = 'AVAILABLE'
), unpaid AS (
  SELECT id, "status" FROM "EarningEntry" entry
  WHERE "type" = 'AD_EARNING' AND (
    "status" IN ('PENDING', 'VERIFIED')
    OR id IN (SELECT released.id FROM released WHERE released.running > coalesce((
      SELECT sum("amountMinor") FROM "Payout" payout WHERE payout."driverId" = released."driverId" AND payout."status" NOT IN ('FAILED', 'CANCELLED', 'REVERSED', 'REJECTED')), 0)))
), held AS (
  UPDATE "EarningEntry" entry SET "status" = 'HELD', "availableAt" = NULL,
    "metadata" = coalesce(entry."metadata", '{}'::jsonb) || jsonb_build_object('heldReason', 'LEGACY_RATE_REVIEW', 'statusBeforeHold', unpaid."status")
  FROM unpaid WHERE entry.id = unpaid.id
  RETURNING entry.id, entry."amountMinor", unpaid."status" AS previous
)
INSERT INTO "AuditLog" (id, "actorRole", "action", "entityType", "entityId", "before", "after")
SELECT gen_random_uuid(), 'SYSTEM', 'EARNING_HELD', 'EarningEntry', held.id::text,
  jsonb_build_object('status', held.previous), jsonb_build_object('status', 'HELD', 'amountMinor', held."amountMinor"::text, 'reason', 'LEGACY_RATE_REVIEW')
FROM held;
