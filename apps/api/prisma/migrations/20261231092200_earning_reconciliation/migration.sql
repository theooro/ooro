-- Additive: earnings a reconciliation scan found wrong. No ledger row is read or written here.
CREATE TABLE "EarningReconciliationFlag" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "earningEntryId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "rideId" UUID,
    "reason" TEXT NOT NULL,
    "recordedAmountMinor" BIGINT NOT NULL,
    "expectedAmountMinor" BIGINT NOT NULL,
    "entryStatus" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "decisionNote" TEXT,
    "reviewedBy" UUID,
    "reviewedAt" TIMESTAMP(3),
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EarningReconciliationFlag_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EarningReconciliationFlag_reviewed" CHECK ("status" = 'OPEN' OR ("status" = 'REVIEWED' AND "decisionNote" IS NOT NULL AND "reviewedBy" IS NOT NULL AND "reviewedAt" IS NOT NULL)),
    CONSTRAINT "EarningReconciliationFlag_earningEntryId_fkey" FOREIGN KEY ("earningEntryId") REFERENCES "EarningEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EarningReconciliationFlag_earningEntryId_reason_key" ON "EarningReconciliationFlag"("earningEntryId", "reason");
CREATE INDEX "EarningReconciliationFlag_status_detectedAt_idx" ON "EarningReconciliationFlag"("status", "detectedAt");

-- A flag is never removed, and changes only once: from open to reviewed, adding the decision.
CREATE FUNCTION ooro_reconciliation_flag() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."status" = 'OPEN' AND NEW."status" = 'REVIEWED'
    AND to_jsonb(NEW) - '{status,decisionNote,reviewedBy,reviewedAt}'::text[] = to_jsonb(OLD) - '{status,decisionNote,reviewedBy,reviewedAt}'::text[] THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'reconciliation flags are append-only and reviewed once';
END $$;
CREATE TRIGGER ooro_reconciliation_flag BEFORE UPDATE OR DELETE ON "EarningReconciliationFlag" FOR EACH ROW EXECUTE FUNCTION ooro_reconciliation_flag();
