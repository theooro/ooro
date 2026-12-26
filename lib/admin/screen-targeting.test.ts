import test from "node:test";
import assert from "node:assert/strict";
import { addScreens, filterScreens, isAssignable, targetingSummary, selectionRequest } from "./screen-targeting";

const screen = (id: string, area: string, state = "ONLINE", connectivity = "ONLINE") => ({ screenId: id, screenName: `Screen ${id}`, screenType: "AUTO_SCREEN", city: "Bengaluru", area, state, connectivity, vehicleIdentifier: `KA-${id}` });
const fleet = [screen("1", "Koramangala"), screen("2", "Indiranagar"), screen("3", "Koramangala", "MAINTENANCE"), screen("4", "Koramangala", "ONLINE", "OFFLINE"), screen("5", "Koramangala")];

test("screens are found by area, vehicle or name", () => {
  assert.deepEqual(filterScreens(fleet, "ALL", " koramangala ").map(item => item.screenId), ["1", "3", "4", "5"]);
  assert.deepEqual(filterScreens(fleet, "ALL", "ka-2").map(item => item.screenId), ["2"]);
  assert.equal(filterScreens(fleet, "CAB_SCREEN", "").length, 0);
});

test("adding N screens never exceeds N and skips unavailable and already chosen ones", () => {
  assert.deepEqual(addScreens(["1"], filterScreens(fleet, "ALL", "koramangala"), 2), ["1", "4", "5"]);
  assert.deepEqual(addScreens([], fleet, 100), ["1", "2", "4", "5"]);
  for (const count of [0, -1, Number.NaN, 1.5]) assert.deepEqual(addScreens([], fleet, count), [], String(count));
  assert.equal(isAssignable(fleet[2]!), false);
});

test("the summary counts what an operator is about to publish to", () => {
  assert.deepEqual(targetingSummary(["1", "3", "4", "gone"], fleet), { selected: 4, available: 4, offline: 1, unavailable: 2 });
});

test("a campaign larger than one request can still be saved", () => {
  const many = Array.from({ length: 1500 }, (_, index) => `screen-${index}`);
  assert.deepEqual(selectionRequest(["a"], ["a", "b"]), { screenIds: ["a", "b"], expectedScreenIds: ["a"] });
  assert.deepEqual(selectionRequest(many, [...many].reverse()), {});
  // A few changes to a large campaign travel as the changes alone.
  assert.deepEqual(selectionRequest(many, [...many.slice(1), "new"]), { addScreenIds: ["new"], removeScreenIds: [many[0]] });
  assert.equal(selectionRequest(many, many.slice(0, 500)).removeScreenIds?.length, 1000);
  assert.match(selectionRequest(many, many.slice(0, 499)).error ?? "", /more than 1,000/i);
  assert.match(selectionRequest([], many.concat("x")).error ?? "", /more than 1,000/i);
  assert.deepEqual(selectionRequest(many, []), { screenIds: [] });
});
