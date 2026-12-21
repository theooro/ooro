ALTER TABLE "Vehicle" ADD COLUMN "fleetOrganizationId" UUID;

CREATE TABLE "FleetMembership" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "accountId" UUID NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'OWNER',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetMembership_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FleetRequest" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "submittedByAccountId" UUID NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestType" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "details" JSONB NOT NULL,
  "reviewNotes" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" UUID,
  "scheduledFor" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FleetRequestHistory" (
  "id" UUID NOT NULL,
  "requestId" UUID NOT NULL,
  "fromStatus" TEXT,
  "toStatus" TEXT NOT NULL,
  "note" TEXT,
  "actorType" TEXT NOT NULL,
  "actorAccountId" UUID,
  "actorUserId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FleetRequestHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FleetMembership_accountId_key" ON "FleetMembership"("accountId");
CREATE INDEX "FleetMembership_organizationId_status_idx" ON "FleetMembership"("organizationId", "status");
CREATE UNIQUE INDEX "FleetMembership_organizationId_accountId_key" ON "FleetMembership"("organizationId", "accountId");
CREATE INDEX "FleetRequest_organizationId_status_createdAt_idx" ON "FleetRequest"("organizationId", "status", "createdAt");
CREATE UNIQUE INDEX "FleetRequest_organizationId_idempotencyKey_key" ON "FleetRequest"("organizationId", "idempotencyKey");
CREATE INDEX "FleetRequestHistory_requestId_createdAt_idx" ON "FleetRequestHistory"("requestId", "createdAt");
CREATE INDEX "Vehicle_fleetOrganizationId_status_idx" ON "Vehicle"("fleetOrganizationId", "status");

ALTER TABLE "FleetMembership" ADD CONSTRAINT "FleetMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FleetMembership" ADD CONSTRAINT "FleetMembership_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "WebAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FleetRequest" ADD CONSTRAINT "FleetRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FleetRequest" ADD CONSTRAINT "FleetRequest_submittedByAccountId_fkey" FOREIGN KEY ("submittedByAccountId") REFERENCES "WebAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FleetRequestHistory" ADD CONSTRAINT "FleetRequestHistory_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "FleetRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FleetRequestHistory" ADD CONSTRAINT "FleetRequestHistory_actorAccountId_fkey" FOREIGN KEY ("actorAccountId") REFERENCES "WebAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FleetRequestHistory" ADD CONSTRAINT "FleetRequestHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_fleetOrganizationId_fkey" FOREIGN KEY ("fleetOrganizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
