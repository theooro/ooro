-- Months of history, so queries meet tables of a realistic size: 500 past screens, 8 campaigns,
-- 5 million proofs with their playback events over 90 days, and 1.5 million heartbeats.
INSERT INTO "Campaign" (id, name, status, "updatedAt")
  SELECT md5('hc' || c)::uuid, 'History campaign ' || c, 'COMPLETED', now() FROM generate_series(0, 7) c;
INSERT INTO "Creative" (id, "campaignId", name, type, status)
  SELECT md5('hv' || c)::uuid, md5('hc' || c)::uuid, 'History creative', 'IMAGE', 'APPROVED' FROM generate_series(0, 7) c;
INSERT INTO "Display" (id, "deviceId", name, "updatedAt")
  SELECT md5('hd' || d)::uuid, 'history-' || d, 'History screen ' || d, now() FROM generate_series(0, 499) d;
INSERT INTO "ProofOfPlay" (id, "proofId", "displayId", "campaignId", "creativeId", "playbackStartedAt", "playbackEndedAt", "expectedDuration", "actualDuration", "playbackCompleted", status)
  SELECT gen_random_uuid(), 'history-' || n, md5('hd' || n % 500)::uuid, md5('hc' || n % 8)::uuid, md5('hv' || n % 8)::uuid,
         at, at + interval '10 seconds', 10, 10, true, 'VALID'
  FROM generate_series(1, 5000000) n, LATERAL (SELECT now() - interval '1 day' - (n * interval '1.55 seconds') AS at) t;
INSERT INTO "PlaybackEvent" (id, "eventId", "displayId", "campaignId", "creativeId", "eventType", "occurredAt")
  SELECT gen_random_uuid(), "proofId", "displayId", "campaignId", "creativeId", 'CREATIVE_COMPLETED', "playbackStartedAt" FROM "ProofOfPlay" WHERE "proofId" LIKE 'history-%';
INSERT INTO "DisplayHeartbeat" (id, "displayId", "occurredAt")
  SELECT gen_random_uuid(), md5('hd' || n % 500)::uuid, now() - interval '1 day' - (n * interval '5 seconds') FROM generate_series(1, 1500000) n;
-- Docker gives PostgreSQL 64 MB of shared memory by default, too little for a parallel vacuum this size.
VACUUM (PARALLEL 0, ANALYZE);
