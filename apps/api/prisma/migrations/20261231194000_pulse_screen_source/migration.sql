-- Additive: historical sessions remain explicitly PHONE; no telemetry or financial row is rewritten.
ALTER TABLE "PulseSession" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'PHONE';
