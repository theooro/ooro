-- Finance reconciliation inventory only. Never correct, delete, or reverse historical entries here.
-- Run on an approved representative clone before migration; retain output in private Finance evidence.
BEGIN TRANSACTION READ ONLY;
SELECT e.id AS "earningId", e."driverId", e."rideId", e.type, e."amountMinor", e.status,
       r.state AS "rideState", e."createdAt", 'CANCELLED_RIDE_RECONCILIATION_REQUIRED' AS reason
FROM "EarningEntry" e JOIN "Ride" r ON r.id = e."rideId"
WHERE (r.state = 'CANCELLED' OR EXISTS (
  SELECT 1 FROM "RideEvent" ev WHERE ev."rideId" = r.id AND ev."eventType" = 'RIDE_CANCELLED'
))
ORDER BY e."createdAt", e.id;
-- Duty earnings without a ride are deliberately outside cancellation reconciliation.
ROLLBACK;
