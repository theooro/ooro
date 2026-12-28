
ALTER TABLE "PassengerAction" ALTER COLUMN "shiftId" DROP NOT NULL, ADD COLUMN "displayId" UUID REFERENCES "Display"("id") ON DELETE NO ACTION;
ALTER TABLE "PassengerAction" ADD CONSTRAINT "PassengerAction_dim_shift_required" CHECK (action <> 'DIM_REQUEST' OR "shiftId" IS NOT NULL);
CREATE INDEX "PassengerAction_displayId_createdAt_idx" ON "PassengerAction"("displayId", "createdAt");
