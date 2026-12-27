CREATE INDEX "ProofOfPlay_displayId_campaignId_status_playbackStartedAt_idx" ON "ProofOfPlay"("displayId", "campaignId", "status", "playbackStartedAt");
CREATE INDEX "DisplayCampaignAssignment_campaignId_active_idx" ON "DisplayCampaignAssignment"("campaignId", "active");
