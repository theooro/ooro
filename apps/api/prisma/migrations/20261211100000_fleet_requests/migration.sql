CREATE TABLE "FleetRequest" (
 "id" UUID NOT NULL, "organizationId" UUID NOT NULL, "submittedById" UUID NOT NULL,
 "kind" TEXT NOT NULL, "subject" TEXT NOT NULL, "subjectKey" TEXT NOT NULL,
 "description" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "FleetRequest_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "FleetRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "FleetRequest_kind_check" CHECK ("kind" IN ('INSTALLATION','ONBOARDING','ISSUE')),
 CONSTRAINT "FleetRequest_status_check" CHECK ("status" IN ('SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','SCHEDULED','COMPLETED'))
);
CREATE INDEX "FleetRequest_organizationId_createdAt_idx" ON "FleetRequest"("organizationId", "createdAt");
CREATE INDEX "FleetRequest_status_createdAt_idx" ON "FleetRequest"("status", "createdAt");
CREATE UNIQUE INDEX "FleetRequest_open_unique" ON "FleetRequest"("organizationId", "kind", "subjectKey") WHERE "status" NOT IN ('REJECTED','COMPLETED');
CREATE TABLE "FleetRequestHistory" (
 "id" UUID NOT NULL, "requestId" UUID NOT NULL, "fromStatus" TEXT, "toStatus" TEXT NOT NULL,
 "actorId" UUID NOT NULL, "actorRole" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "FleetRequestHistory_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "FleetRequestHistory_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "FleetRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "FleetRequestHistory_requestId_createdAt_idx" ON "FleetRequestHistory"("requestId", "createdAt");
