-- Additive indexes for the admin audit log. No rows are changed.
-- Building them blocks writes to "AuditLog" until the migration commits. On a large table,
-- run these statements by hand with CONCURRENTLY first; IF NOT EXISTS then makes this a no-op.
CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_id_idx" ON "AuditLog"("createdAt", "id");
CREATE INDEX IF NOT EXISTS "AuditLog_actorId_createdAt_id_idx" ON "AuditLog"("actorId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AuditLog_action_createdAt_id_idx" ON "AuditLog"("action", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AuditLog_entityId_createdAt_id_idx" ON "AuditLog"("entityId", "createdAt", "id");
