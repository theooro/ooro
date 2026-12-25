import test from "node:test";
import assert from "node:assert/strict";
import { unpairOutcome } from "./unpair-response";

test("queued unpair remains removal pending until device acknowledgement", () => {
  const result = unpairOutcome({ pendingDeviceCleanup: true });
  assert.equal(result.pairingStatus, "REMOVAL_PENDING");
  assert.match(result.message, /until it acknowledges/);
});
test("server-confirmed absence of cleanup permits UNPAIRED", () => {
  assert.equal(unpairOutcome({ pendingDeviceCleanup: false }).pairingStatus, "UNPAIRED");
});
test("unknown response must not imply pairing credentials were cleared", () => {
  for (const value of [undefined, null, {}, {pendingDeviceCleanup:"false"}]) assert.throws(() => unpairOutcome(value), /could not be confirmed/);
});
