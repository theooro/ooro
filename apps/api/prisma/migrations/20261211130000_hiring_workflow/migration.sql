CREATE TABLE "HiringJob" (
  "id" UUID NOT NULL,
  "slug" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "location" TEXT NOT NULL,
  "employmentType" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "requirements" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "responsibilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "publishedAt" TIMESTAMP(3),
  "createdById" UUID NOT NULL,
  "updatedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HiringJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HiringJob_slug_key" ON "HiringJob"("slug");
CREATE INDEX "HiringJob_status_publishedAt_idx" ON "HiringJob"("status", "publishedAt");

CREATE TABLE "HiringApplication" (
  "id" UUID NOT NULL,
  "jobId" UUID NOT NULL,
  "applicantName" TEXT NOT NULL,
  "applicantEmail" TEXT NOT NULL,
  "coverLetter" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "resumeObjectKey" TEXT NOT NULL,
  "resumeSha256" TEXT NOT NULL,
  "resumeSizeBytes" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HiringApplication_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HiringApplication_resumeObjectKey_key" ON "HiringApplication"("resumeObjectKey");
CREATE INDEX "HiringApplication_jobId_status_createdAt_idx" ON "HiringApplication"("jobId", "status", "createdAt");
ALTER TABLE "HiringApplication" ADD CONSTRAINT "HiringApplication_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "HiringJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "HiringHrGrant" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "previousRole" TEXT NOT NULL,
  "grantedById" UUID NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HiringHrGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HiringHrGrant_userId_key" ON "HiringHrGrant"("userId");
CREATE INDEX "HiringHrGrant_revokedAt_createdAt_idx" ON "HiringHrGrant"("revokedAt", "createdAt");
ALTER TABLE "HiringHrGrant" ADD CONSTRAINT "HiringHrGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HiringHrGrant" ADD CONSTRAINT "HiringHrGrant_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
