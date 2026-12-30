-- One statement, so it can build without blocking heartbeats on a large table.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "DisplayHeartbeat_displayId_receivedAt_idx" ON "DisplayHeartbeat"("displayId", "receivedAt");
