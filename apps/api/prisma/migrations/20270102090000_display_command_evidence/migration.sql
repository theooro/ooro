-- When the screen began a command (server clock), what it returned, and why it could not.
ALTER TABLE "DisplayCommand" ADD COLUMN "startedAt" TIMESTAMP(3), ADD COLUMN "result" JSONB, ADD COLUMN "errorCode" TEXT;
-- Commands this player has said it can carry out. Empty for players that predate the list.
ALTER TABLE "Display" ADD COLUMN "supportedCommands" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
