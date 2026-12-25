ALTER TABLE "GuestCampaignOrder" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "GuestCampaignOrder_idempotencyKey_key" ON "GuestCampaignOrder"("idempotencyKey");
