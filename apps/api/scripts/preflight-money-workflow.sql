-- Read-only. Run before migration 20261231091100_money_workflow; it lists the rows that make it fail:
--   psql "$PLAIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/preflight-money-workflow.sql
-- No rows listed: run `prisma migrate deploy`. Otherwise follow docs/ARCHITECTURE.md, "Duplicate ride earnings".
BEGIN TRANSACTION READ ONLY;

\echo 'Rides with more than one AD_EARNING: rideId | entries | total paise | id:driver:paise:status:createdAt'
SELECT "rideId", count(*), sum("amountMinor"),
  string_agg(concat_ws(':', id, "driverId", "amountMinor", status, "createdAt"), '; ' ORDER BY "createdAt", id)
FROM "EarningEntry" WHERE type = 'AD_EARNING' AND "rideId" IS NOT NULL
GROUP BY "rideId" HAVING count(*) > 1 ORDER BY "rideId";

\echo 'Payout references used more than once: providerRef | payouts | total paise | id:driver:paise:status:createdAt'
SELECT "providerRef", count(*), sum("amountMinor"),
  string_agg(concat_ws(':', id, "driverId", "amountMinor", status, "createdAt"), '; ' ORDER BY "createdAt", id)
FROM "Payout" WHERE "providerRef" IS NOT NULL
GROUP BY "providerRef" HAVING count(*) > 1 ORDER BY "providerRef";

ROLLBACK;
