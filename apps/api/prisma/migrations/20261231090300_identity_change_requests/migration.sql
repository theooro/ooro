-- CreateTable
CREATE TABLE "IdentityChange" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "newValue" TEXT NOT NULL,
    "newCodeHash" TEXT NOT NULL,
    "currentValue" TEXT NOT NULL,
    "currentCodeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdentityChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleChangeRequest" (
    "id" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "requested" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" UUID NOT NULL,
    "decidedBy" UUID,
    "decisionNote" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VehicleChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IdentityChange_driverId_createdAt_idx" ON "IdentityChange"("driverId", "createdAt");

-- CreateIndex
CREATE INDEX "VehicleChangeRequest_status_createdAt_idx" ON "VehicleChangeRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "VehicleChangeRequest_vehicleId_createdAt_idx" ON "VehicleChangeRequest"("vehicleId", "createdAt");

-- AddForeignKey
ALTER TABLE "IdentityChange" ADD CONSTRAINT "IdentityChange_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleChangeRequest" ADD CONSTRAINT "VehicleChangeRequest_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactPhone" TEXT;
