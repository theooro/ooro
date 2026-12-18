CREATE TABLE "DisplaySponsorSlotAuthorization" (
    "id" UUID NOT NULL,
    "displayId" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "creativeId" UUID NOT NULL,
    "contractVersion" INTEGER NOT NULL DEFAULT 1,
    "slotId" TEXT NOT NULL DEFAULT 'V3_SPONSOR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DisplaySponsorSlotAuthorization_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DisplaySponsorSlotAuthorization_displayId_key" ON "DisplaySponsorSlotAuthorization"("displayId");
CREATE INDEX "DisplaySponsorSlotAuthorization_campaignId_creativeId_idx" ON "DisplaySponsorSlotAuthorization"("campaignId", "creativeId");

ALTER TABLE "DisplaySponsorSlotAuthorization" ADD CONSTRAINT "DisplaySponsorSlotAuthorization_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "Display"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DisplaySponsorSlotAuthorization" ADD CONSTRAINT "DisplaySponsorSlotAuthorization_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DisplaySponsorSlotAuthorization" ADD CONSTRAINT "DisplaySponsorSlotAuthorization_creativeId_fkey" FOREIGN KEY ("creativeId") REFERENCES "Creative"("id") ON DELETE CASCADE ON UPDATE CASCADE;
