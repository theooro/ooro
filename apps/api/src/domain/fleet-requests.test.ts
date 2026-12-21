import test from "node:test";
import assert from "node:assert/strict";
import { canTransitionFleetRequest } from "./fleet-requests.js";

test("fleet requests follow review, decision, scheduling and completion transitions", () => {
  assert.equal(canTransitionFleetRequest("SUBMITTED", "UNDER_REVIEW"), true);
  assert.equal(canTransitionFleetRequest("UNDER_REVIEW", "APPROVED"), true);
  assert.equal(canTransitionFleetRequest("APPROVED", "SCHEDULED"), true);
  assert.equal(canTransitionFleetRequest("SCHEDULED", "COMPLETED"), true);
  assert.equal(canTransitionFleetRequest("SUBMITTED", "COMPLETED"), false);
  assert.equal(canTransitionFleetRequest("REJECTED", "APPROVED"), false);
  assert.equal(canTransitionFleetRequest("COMPLETED", "SUBMITTED"), false);
  assert.equal(canTransitionFleetRequest("NOT_A_STATUS", "APPROVED"), false);
});
