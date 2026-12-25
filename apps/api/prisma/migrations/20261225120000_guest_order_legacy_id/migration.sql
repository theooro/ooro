ALTER TABLE "GuestCampaignOrder" ADD COLUMN "legacyId" TEXT;
CREATE UNIQUE INDEX "GuestCampaignOrder_legacyId_key" ON "GuestCampaignOrder"("legacyId");
