-- CreateTable
CREATE TABLE "CampaignPublishJob" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "total" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "actorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignPublishJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPublishTarget" (
    "jobId" UUID NOT NULL,
    "displayId" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,

    CONSTRAINT "CampaignPublishTarget_pkey" PRIMARY KEY ("jobId","displayId")
);

-- CreateIndex
CREATE INDEX "CampaignPublishJob_status_createdAt_idx" ON "CampaignPublishJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "CampaignPublishJob_campaignId_createdAt_idx" ON "CampaignPublishJob"("campaignId", "createdAt");

-- CreateIndex
CREATE INDEX "CampaignPublishTarget_jobId_state_idx" ON "CampaignPublishTarget"("jobId", "state");

-- AddForeignKey
ALTER TABLE "CampaignPublishJob" ADD CONSTRAINT "CampaignPublishJob_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPublishTarget" ADD CONSTRAINT "CampaignPublishTarget_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "CampaignPublishJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

