-- Rebuild every retained Pulse summary under the versioned location filter.
-- Purged sessions keep their historical summaries because their source samples
-- are no longer retained and cannot be recomputed without inventing data.
UPDATE "PulseSession"
SET "dirty" = TRUE
WHERE "samplesPurgedAt" IS NULL;
