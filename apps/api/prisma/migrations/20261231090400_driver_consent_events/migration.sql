-- CreateTable
CREATE TABLE "DriverConsentEvent" (
    "id" UUID NOT NULL,
    "sequence" SERIAL NOT NULL,
    "driverId" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "locale" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriverConsentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DriverConsentEvent_driverId_purpose_sequence_idx" ON "DriverConsentEvent"("driverId", "purpose", "sequence");

-- AddForeignKey
ALTER TABLE "DriverConsentEvent" ADD CONSTRAINT "DriverConsentEvent_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

