import assert from "node:assert/strict";
import test from "node:test";
import { mergeLivePositions, parseLiveMessage } from "./live-tracking";

const screen = { id: "a", name: "A", campaignName: "Kept", lastLatitude: 12, lastLongitude: 77, lastLocationAt: "2027-01-01T00:00:10Z", lastHeartbeatAt: "2027-01-01T00:00:10Z" };

test("a live update moves a screen forward and keeps everything else about it", () => {
  const [next] = mergeLivePositions([screen], [{ id: "a", lastLatitude: 13, lastLongitude: 78, lastLocationAt: "2027-01-01T00:00:12Z", lastHeartbeatAt: "2027-01-01T00:00:05Z" }]);
  assert.equal(next.lastLatitude, 13);
  assert.equal(next.campaignName, "Kept");
  assert.equal(next.lastHeartbeatAt, screen.lastHeartbeatAt, "an older heartbeat is ignored");
  assert.equal(screen.lastLatitude, 12);
});

test("an older position never replaces a newer one, and unknown screens wait for the list", () => {
  assert.deepEqual(mergeLivePositions([screen], [{ id: "a", lastLatitude: 1, lastLongitude: 1, lastLocationAt: "2027-01-01T00:00:09Z" }, { id: "b", lastLatitude: 1, lastLongitude: 1 }]), [screen]);
  assert.deepEqual(mergeLivePositions([screen], [], ["a"]), []);
});

test("anything that is not a known message is dropped", () => {
  for (const data of ["", "null", "{}", '{"type":"positions","screens":[]}', '{"type":"snapshot"}']) assert.equal(parseLiveMessage(data), null, data);
  assert.equal(parseLiveMessage('{"type":"alive","at":"x"}')?.type, "alive");
});
