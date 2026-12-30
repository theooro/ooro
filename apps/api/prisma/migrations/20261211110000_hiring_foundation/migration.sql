CREATE TABLE "HiringJob" (
 "id" UUID NOT NULL, "slug" TEXT NOT NULL, "title" TEXT NOT NULL,
 "description" TEXT NOT NULL, "requirements" TEXT NOT NULL, "location" TEXT NOT NULL,
 "employmentType" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'DRAFT',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "HiringJob_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "HiringJob_status_check" CHECK ("status" IN ('DRAFT','PUBLISHED','CLOSED','ARCHIVED'))
);
CREATE UNIQUE INDEX "HiringJob_slug_key" ON "HiringJob"("slug");
CREATE INDEX "HiringJob_status_createdAt_idx" ON "HiringJob"("status", "createdAt");
CREATE TABLE "HiringApplication" (
 "id" UUID NOT NULL, "jobId" UUID NOT NULL, "applicantName" TEXT NOT NULL,
 "email" TEXT NOT NULL, "coverNote" TEXT, "resumeKey" TEXT NOT NULL,
 "resumeSha256" TEXT NOT NULL, "resumeSize" INTEGER NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "HiringApplication_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "HiringApplication_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "HiringJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "HiringApplication_resumeSize_check" CHECK ("resumeSize" > 0 AND "resumeSize" <= 5242880)
);
CREATE UNIQUE INDEX "HiringApplication_resumeKey_key" ON "HiringApplication"("resumeKey");
CREATE INDEX "HiringApplication_jobId_createdAt_idx" ON "HiringApplication"("jobId", "createdAt");
