-- A new screen token used to mean a new pairing, which ends the driver's assignment, shift and ride.
-- The token the server itself issued to replace the present one is the same pairing and changes none of them.
CREATE OR REPLACE FUNCTION end_display_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."vehicleId" IS NOT DISTINCT FROM NEW."vehicleId" AND EXISTS (
  SELECT 1 FROM "DisplayTokenRenewal" WHERE "displayId" = NEW.id AND "promotedAt" IS NULL
  AND "replacesHash" = OLD."deviceTokenHash" AND "tokenHash" = NEW."deviceTokenHash") THEN
  RETURN NEW;
 END IF;
 UPDATE "DriverAccess" SET "revokedAt" = CURRENT_TIMESTAMP
 WHERE "displayId" = OLD.id AND "revokedAt" IS NULL;
 UPDATE "Ride" SET "state"='CANCELLED',"completedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP
 WHERE "completedAt" IS NULL AND "shiftId" IN
 (SELECT id FROM "DriverShift" WHERE "displayId"=OLD.id AND "endedAt" IS NULL);
 UPDATE "DriverShift" SET "endedAt"=CURRENT_TIMESTAMP
 WHERE "displayId"=OLD.id AND "endedAt" IS NULL;
 UPDATE "DisplayCommand" SET "status"='CANCELLED'
 WHERE "displayId"=OLD.id AND "commandType"='TEMPORARY_DIM'
 AND "status" IN ('QUEUED','DELIVERED','RECEIVED','PROCESSING');
 RETURN NEW;
END;
$$;
