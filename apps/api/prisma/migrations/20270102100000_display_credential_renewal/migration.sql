-- Renewed screen credentials expire. Credentials issued before renewal existed have no date and keep working.
ALTER TABLE "Display" ADD COLUMN "deviceTokenExpiresAt" TIMESTAMP(3);
-- The next credential of a screen. It replaces the current one only when the screen first uses it.
CREATE TABLE "DisplayTokenRenewal" (
  "displayId" UUID NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "replacesHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "promotedAt" TIMESTAMP(3),
  CONSTRAINT "DisplayTokenRenewal_pkey" PRIMARY KEY ("displayId"),
  CONSTRAINT "DisplayTokenRenewal_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "Display"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DisplayTokenRenewal_tokenHash_key" ON "DisplayTokenRenewal"("tokenHash");
CREATE INDEX "DisplayTokenRenewal_replacesHash_idx" ON "DisplayTokenRenewal"("replacesHash");
