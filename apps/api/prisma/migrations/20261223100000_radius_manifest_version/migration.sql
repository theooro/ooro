BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "RadiusPermit" ADD COLUMN "manifestVersion" INTEGER;
COMMIT;
