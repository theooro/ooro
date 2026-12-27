ALTER TABLE "Campaign" ADD COLUMN "agreedAmountPaise" BIGINT;

-- Money received and returned for a campaign. Corrections are new rows.
CREATE TABLE "CampaignLedgerEntry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaignId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "reference" TEXT NOT NULL,
    "actorId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CampaignLedgerEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CampaignLedgerEntry_sign" CHECK (("type" = 'PAYMENT' AND "amountPaise" > 0) OR ("type" = 'REFUND' AND "amountPaise" < 0))
);
CREATE UNIQUE INDEX "CampaignLedgerEntry_type_reference_key" ON "CampaignLedgerEntry"("type", "reference");
CREATE INDEX "CampaignLedgerEntry_campaignId_idx" ON "CampaignLedgerEntry"("campaignId");

CREATE FUNCTION ooro_append_only() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER ooro_ledger_append_only BEFORE UPDATE OR DELETE ON "CampaignLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION ooro_append_only();

-- Payments recorded before the ledger existed.
INSERT INTO "CampaignLedgerEntry" ("campaignId", "type", "amountPaise", "reference", "note", "createdAt")
  SELECT (response->>'campaignId')::uuid, 'PAYMENT', (response->>'amountPaise')::bigint, substr(key, length('offline-payment:') + 1), 'Recorded before the ledger', "createdAt"
  FROM "IdempotencyKey" WHERE scope = 'CAMPAIGN_OFFLINE_PAYMENT' AND (response->>'amountPaise')::bigint > 0;
