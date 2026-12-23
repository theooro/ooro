BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "RadiusPermit" ADD COLUMN "policyHash" TEXT, ADD COLUMN "proofHash" TEXT;
COMMIT;
