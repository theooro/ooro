ALTER TABLE "DutyLocationEvent"
  ADD COLUMN "assignmentEpoch" UUID,
  ADD COLUMN "source" TEXT;

CREATE INDEX "DutyLocationEvent_assignmentEpoch_occurredAt_idx"
  ON "DutyLocationEvent"("assignmentEpoch", "occurredAt");

ALTER TABLE "DutyLocationEvent"
  ADD CONSTRAINT "DutyLocationEvent_assignmentEpoch_fkey"
  FOREIGN KEY ("assignmentEpoch") REFERENCES "DriverShift"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
