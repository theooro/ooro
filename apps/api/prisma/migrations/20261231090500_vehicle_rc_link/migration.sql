-- AlterTable
ALTER TABLE "Vehicle" ADD COLUMN     "rcDocumentId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_rcDocumentId_key" ON "Vehicle"("rcDocumentId");

