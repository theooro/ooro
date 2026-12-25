import assert from "node:assert/strict";
import { it } from "node:test";
import { connectivityCounts, vehiclePeople } from "./fleet";

it("counts a group's screens by reported connectivity and ignores unknown members", () => {
  const screens = [{ id: "a", connectivity: "ONLINE" as const }, { id: "b", connectivity: "OFFLINE" as const }, { id: "c", connectivity: "NEVER_CONNECTED" as const }, { id: "d", connectivity: "STALE" as const }];
  assert.deepEqual(connectivityCounts(["a", "b", "c", "d", "gone"], screens), { total: 4, online: 1, stale: 1, offline: 1, neverConnected: 1 });
});

it("keeps the registered driver, relief drivers and shift holder apart", () => {
  const drivers = [{ id: "1", user: { name: "Asha" } }, { id: "2", user: { name: "Ravi" } }, { id: "3", user: { name: null } }];
  const people = vehiclePeople({ id: "v", driverId: "1" }, {
    drivers,
    accesses: [{ driverId: "1", vehicleId: "v" }, { driverId: "2", vehicleId: "v" }, { driverId: "2", vehicleId: "v" }, { driverId: "3", vehicleId: "other" }],
    shifts: [{ driverId: "2", vehicleId: "v" }],
  });
  assert.deepEqual(people, { registered: "Asha", relief: ["Ravi"], shiftHolder: "Ravi" });
  assert.deepEqual(vehiclePeople({ id: "x", driverId: "3" }, { drivers, accesses: [], shifts: [] }), { registered: "Driver 3", relief: [], shiftHolder: null });
});
