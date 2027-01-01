-- A long-lived Link grant authenticates peers. Sensitive phone positioning has
-- its own short server-side lease, refreshed only by current-assignment HTTPS.
ALTER TABLE "LinkGrant"
  ADD COLUMN "locationAuthorizedUntil" TIMESTAMP(3);
