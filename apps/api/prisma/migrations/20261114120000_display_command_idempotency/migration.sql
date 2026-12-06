ALTER TABLE "DisplayCommand" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "DisplayCommand_idempotencyKey_key" ON "DisplayCommand"("idempotencyKey");
