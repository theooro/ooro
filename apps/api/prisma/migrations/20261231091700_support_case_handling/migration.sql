-- Staff handling of driver support tickets, safety incidents and roadside requests.
ALTER TABLE "SupportTicket" ADD COLUMN "assigneeId" UUID, ADD COLUMN "resolutionNote" TEXT;
ALTER TABLE "SafetyIncident" ADD COLUMN "assigneeId" UUID, ADD COLUMN "resolutionNote" TEXT;
ALTER TABLE "RoadsideRequest" ADD COLUMN "assigneeId" UUID, ADD COLUMN "resolutionNote" TEXT;
