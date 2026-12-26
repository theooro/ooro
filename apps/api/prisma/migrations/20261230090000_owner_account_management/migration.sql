-- Additive only: owner account lifecycle and invitation conflict tracking.
ALTER TABLE "User" ADD COLUMN "deactivatedAt" TIMESTAMP(3),
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "statusBeforeDeactivation" TEXT;
ALTER TABLE "AdminInvitation" ADD COLUMN "targetUserId" UUID,
  ADD COLUMN "conflictUserId" UUID;
