ALTER TABLE "DisplayPairingCode"
ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'SCREEN_PAIRING';

CREATE INDEX "DisplayPairingCode_purpose_expiresAt_idx"
ON "DisplayPairingCode"("purpose", "expiresAt");
