import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isRecentMapLocation } from "./map-location";

test("only valid, recent GPS fixes are eligible for the live map", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const point = { lastLatitude: 12.97, lastLongitude: 77.59, lastLocationAccuracy: 8, lastLocationAt: new Date(now).toISOString() };
  assert.equal(isRecentMapLocation(point, now), true);
  for (const candidate of [
    { ...point, lastLatitude: 91 }, { ...point, lastLongitude: -181 },
    { ...point, lastLocationAccuracy: null }, { ...point, lastLocationAccuracy: -1 },
    { ...point, lastLocationAt: "invalid" }, { ...point, lastLocationAt: new Date(now + 1).toISOString() },
    { ...point, lastLocationAt: new Date(now - 600_001).toISOString() },
  ]) assert.equal(isRecentMapLocation(candidate, now), false);
  assert.equal(isRecentMapLocation({ ...point, lastLocationAt: new Date(now - 600_000).toISOString() }, now), true);
});
