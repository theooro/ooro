-- Who did each step, so the next step can insist on somebody else.
ALTER TABLE "EarningEntry" ADD COLUMN "createdBy" UUID, ADD COLUMN "verifiedBy" UUID, ADD COLUMN "releasedBy" UUID;
ALTER TABLE "Payout" ADD COLUMN "reviewedBy" UUID, ADD COLUMN "approvedBy" UUID;
ALTER TABLE "DriverCompensation" ADD COLUMN "approvedBy" UUID, ADD COLUMN "approvedAt" TIMESTAMP(3);

CREATE TABLE "RefundRequest" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaignId" UUID NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "reference" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" UUID,
    "decidedAt" TIMESTAMP(3),
    CONSTRAINT "RefundRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RefundRequest_two_people" CHECK ("status" <> 'APPROVED' OR "decidedBy" <> "requestedBy")
);
CREATE UNIQUE INDEX "RefundRequest_pending_reference_key" ON "RefundRequest"("reference") WHERE "status" = 'PENDING';
CREATE INDEX "RefundRequest_status_createdAt_idx" ON "RefundRequest"("status", "createdAt");

-- Financial history cannot be edited or removed. The one change allowed is the database clearing the
-- actor when that account is deleted.
CREATE FUNCTION ooro_financial_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."actorId" IS NULL AND to_jsonb(NEW) - 'actorId' = to_jsonb(OLD) - 'actorId' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'financial audit records are append-only';
END $$;
CREATE TRIGGER ooro_financial_audit BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW
  WHEN (OLD."entityType" IN ('EarningEntry', 'Payout', 'PayoutMethod', 'CompensationPlan', 'DriverCompensation', 'RefundRequest')
    OR OLD."action" LIKE 'CAMPAIGN_PAYMENT%' OR OLD."action" LIKE 'CAMPAIGN_REFUND%' OR OLD."action" LIKE 'CAMPAIGN_AMOUNT%'
    OR OLD."action" LIKE 'PAYOUT%' OR OLD."action" LIKE 'COMPENSATION%')
  EXECUTE FUNCTION ooro_financial_audit();

-- Rollback protection. Releases before compensation plans pay a rate nobody approved and send payouts
-- straight to processing. These act on exactly what they write; this release writes neither.
CREATE FUNCTION ooro_hold_legacy_earning() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."metadata" := coalesce(NEW."metadata", '{}'::jsonb) || jsonb_build_object('legacyAmountMinor', NEW."amountMinor", 'heldReason', 'UNAPPROVED_LEGACY_RATE');
  NEW."amountMinor" := 0;
  NEW."status" := 'HELD';
  -- A different type, so a repeated completion cannot collide with the one-per-ride index.
  NEW."type" := 'LEGACY_HELD';
  RETURN NEW;
END $$;
CREATE TRIGGER ooro_hold_legacy_earning BEFORE INSERT ON "EarningEntry" FOR EACH ROW WHEN (NEW."type" = 'AD_EARNING') EXECUTE FUNCTION ooro_hold_legacy_earning();

CREATE FUNCTION ooro_refuse_legacy_payout() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payouts are suspended while an earlier release is running';
END $$;
CREATE TRIGGER ooro_refuse_legacy_payout BEFORE INSERT ON "Payout" FOR EACH ROW WHEN (NEW."status" = 'PROCESSING') EXECUTE FUNCTION ooro_refuse_legacy_payout();
