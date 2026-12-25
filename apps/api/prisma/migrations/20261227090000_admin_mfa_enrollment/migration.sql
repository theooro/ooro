CREATE TABLE "AdminMfaEnrollment" (
  "userId" UUID NOT NULL,
  "codeHash" TEXT NOT NULL,
  "challengeHash" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminMfaEnrollment_pkey" PRIMARY KEY ("userId")
);

-- Cutover: end every privileged session issued before mandatory MFA.
UPDATE "Session" SET "revokedAt" = CURRENT_TIMESTAMP
WHERE "revokedAt" IS NULL AND "userId" IN (
  SELECT "id" FROM "User" WHERE "role" IN ('ADMIN', 'SUPER_ADMIN', 'OPERATIONS', 'SUPPORT', 'FINANCE', 'HR')
);
