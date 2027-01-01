import assert from "node:assert/strict";
import test from "node:test";
import { clusterPoints, filterMapScreens, LIVE_LOCATION_MAX_AGE_SECONDS, locationFreshness, mapFilterOptions, summarizeMapScreens, validCoordinates, type MapScreen } from "./map-screens";

const now = Date.parse("2026-01-01T12:00:00Z");
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();
const screen = (over: Partial<MapScreen> = {}): MapScreen => ({ id: "a", name: "Alpha", lastLatitude: 12.9, lastLongitude: 77.5, lastLocationAt: ago(10), lastHeartbeatAt: ago(30), ...over });

test("coordinates must be real points on the globe", () => {
  assert.equal(validCoordinates(screen()), true);
  for (const bad of [{ lastLatitude: null }, { lastLongitude: undefined }, { lastLatitude: 91 }, { lastLongitude: -181 }, { lastLatitude: Number.NaN }, { lastLatitude: 0, lastLongitude: 0 }])
    assert.equal(validCoordinates(screen(bad)), false, JSON.stringify(bad));
});

test("a location is live only when both the GPS fix and the heartbeat are fresh", () => {
  assert.equal(locationFreshness(screen(), now), "LIVE");
  assert.equal(locationFreshness(screen({ lastLocationAt: ago(LIVE_LOCATION_MAX_AGE_SECONDS) }), now), "LIVE");
  assert.equal(locationFreshness(screen({ lastLocationAt: ago(LIVE_LOCATION_MAX_AGE_SECONDS + 1) }), now), "STALE");
  assert.equal(locationFreshness(screen({ lastLocationAt: ago(3600) }), now), "STALE");
  assert.equal(locationFreshness(screen({ lastHeartbeatAt: ago(3600) }), now), "STALE");
  assert.equal(locationFreshness(screen({ lastLocationAt: null }), now), "STALE");
  assert.equal(locationFreshness(screen({ lastLocationAt: ago(-1) }), now), "STALE", "future clock tolerance must not extend the live-location window");
  assert.equal(locationFreshness(screen({ lastLocationAt: "not-a-timestamp" }), now), "STALE");
  assert.equal(locationFreshness(screen({ lastLocationAt: ago(-3600) }), now), "STALE");
  assert.equal(locationFreshness(screen({ lastLatitude: null }), now), "NONE");
});

test("filters and search use the values screens actually report", () => {
  const rows = [
    screen({ vehicle: { registrationNumber: "KA01", city: "Mysuru", type: "AUTO" }, currentCampaignId: "c1", campaignName: "Diwali" }),
    screen({ id: "b", name: "Beta", lastHeartbeatAt: null, lastLatitude: null, lastLongitude: null, vehicle: { registrationNumber: "AP02", city: "Tirupati", type: "CAB" } }),
  ];
  assert.deepEqual(mapFilterOptions(rows), { city: ["Mysuru", "Tirupati"], vehicleType: ["AUTO", "CAB"], vehicle: ["AP02", "KA01"], campaign: [["c1", "Diwali"]] });
  const ids = (filters: Record<string, string>, search = "") => filterMapScreens(rows, filters, search, now).map(row => row.id);
  assert.deepEqual(ids({}), ["a", "b"]);
  assert.deepEqual(ids({ city: "Tirupati", status: "NEVER_CONNECTED" }), ["b"]);
  assert.deepEqual(ids({ vehicle: "KA01", campaign: "c1", vehicleType: "AUTO" }), ["a"]);
  assert.deepEqual(ids({}, " ap02 "), ["b"]);
  assert.deepEqual(ids({}, "diwali"), ["a"]);
  assert.deepEqual(summarizeMapScreens(rows, now), { total: 2, online: 1, offline: 1, live: 1, stale: 0, noLocation: 1 });
});

test("nearby plot points are grouped and distant ones stay apart", () => {
  const points = [screen(), screen({ id: "b", lastLatitude: 12.9001, lastLongitude: 77.5001 }), screen({ id: "c", lastLatitude: 17, lastLongitude: 82 }), screen({ id: "d", lastLatitude: null })];
  const clusters = clusterPoints(points);
  assert.deepEqual(clusters.map(cluster => cluster.screens.map(item => item.id).sort()).sort(), [["a", "b"], ["c"]]);
  for (const cluster of clusters) assert.ok(cluster.x >= 0 && cluster.x <= 100 && cluster.y >= 0 && cluster.y <= 100);
  const [only] = clusterPoints([screen()]);
  assert.deepEqual([only.x, only.y], [50, 50]);
});
