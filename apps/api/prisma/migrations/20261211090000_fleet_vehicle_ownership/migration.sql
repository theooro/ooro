-- Ownership is explicit; existing vehicles are not associated automatically.
CREATE TABLE "FleetVehicle" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "vehicleId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FleetVehicle_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FleetVehicle_vehicleId_key" ON "FleetVehicle"("vehicleId");
CREATE INDEX "FleetVehicle_organizationId_idx" ON "FleetVehicle"("organizationId");
ALTER TABLE "FleetVehicle" ADD CONSTRAINT "FleetVehicle_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FleetVehicle" ADD CONSTRAINT "FleetVehicle_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
