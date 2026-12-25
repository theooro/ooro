import { test } from "node:test";
import assert from "node:assert/strict";
import { campaignState, deliveryStatus, filterCampaigns, money, remainingPaise, type Booking, type Overview } from "./radius-dashboard";

const now = Date.parse("2026-06-01T12:00:00Z");
const hour = 3_600_000;
const at = (offset: number) => new Date(now + offset).toISOString();
const booking = (over: Partial<Booking> = {}): Booking => ({
  id: "b1", accountId: "a1", organizationId: "o1", creativeId: "c1", status: "LIVE", startsAt: at(-hour), endsAt: at(hour),
  latitude: 12, longitude: 77, radiusMeters: 500, budgetPaise: "1000", spentPaise: "200", pricePaise: 100, createdAt: at(-hour), ...over,
});
const overview: Overview = {
  policy: { version: 1, latitude: 12, longitude: 77, coverageMeters: 3000, radii: [500], pricePaise: 100 },
  applications: [{ accountId: "a1", organizationId: "o1", business: "Corner Bakery, MG Road", status: "APPROVED" }],
  organizations: [{ id: "o1", name: "Bakery Co" }],
  creatives: [{ id: "c1", fileName: "bread.jpg", status: "APPROVED", durationSeconds: 10 }],
  proof: [], bookings: [], deliveries: [],
  counts: { active: 0, scheduled: 0, paused: 0, completed: 0, pending: 0, expired: 0, rejected: 0 },
  totals: { bookings: 0, applications: 0, pendingApplications: 0, budgetPaise: "0", spentPaise: "0" },
  screens: { radiusCapable: 0, online: 0 },
};

test("money keeps paise exact beyond float precision", () => {
  assert.equal(money("9007199254740993"), "₹9,00,71,99,25,47,409.93");
  assert.equal(money(5), "₹0.05");
  assert.equal(money("-150"), "-₹1.50");
  assert.equal(remainingPaise(booking({ budgetPaise: "9007199254740993", spentPaise: "1" })), "9007199254740992");
});

test("state is derived from review status and dates", () => {
  const state = (over: Partial<Booking>) => campaignState(booking(over), now);
  assert.equal(state({}), "ACTIVE");
  assert.equal(state({ startsAt: at(hour), endsAt: at(2 * hour) }), "SCHEDULED");
  assert.equal(state({ status: "PAUSED" }), "PAUSED");
  assert.equal(state({ endsAt: at(0) }), "COMPLETED");
  assert.equal(state({ status: "PAUSED", endsAt: at(-1) }), "COMPLETED");
  assert.equal(state({ status: "PENDING" }), "PENDING");
  assert.equal(state({ status: "PENDING", endsAt: at(-1) }), "EXPIRED");
  assert.equal(state({ status: "REJECTED" }), "REJECTED");
});

test("delivery status names the real blocker and never claims unproven delivery", () => {
  const status = (over: Partial<Booking> = {}, data: Partial<Overview> = {}) => deliveryStatus(booking(over), { ...overview, ...data }, now);
  assert.equal(status().label, "Awaiting first play");
  assert.equal(status({}, { proof: [{ bookingId: "b1", plays: 2, chargedPaise: "200", screens: 1, lastCompletedAt: at(0), reservedPaise: "0" }] }).label, "Plays recorded");
  assert.match(status({}, { policy: null }).detail, /policy/i);
  assert.match(status({ pricePaise: 90 }).detail, /rate/i);
  assert.match(status({ radiusMeters: 250 }).detail, /coverage/i);
  assert.match(status({ latitude: 13 }).detail, /coverage/i);
  assert.match(status({ spentPaise: "950" }).detail, /budget/i);
  assert.match(status({}, { creatives: [] }).detail, /creative/i);
  assert.match(status({}, { applications: [{ ...overview.applications[0], status: "SUSPENDED" }] }).detail, /business/i);
  assert.equal(status({ status: "PENDING" }).label, "Not delivering");
});

test("search and filters combine", () => {
  const data = { ...overview, bookings: [booking(), booking({ id: "b2", status: "PAUSED", latitude: 12.01 })] };
  const ids = (filters: Partial<Parameters<typeof filterCampaigns>[1]>) =>
    filterCampaigns(data, { query: "", state: "", brand: "", centre: "", ...filters }, now).map((b) => b.id);
  assert.deepEqual(ids({}), ["b1", "b2"]);
  assert.deepEqual(ids({ query: "bakery" }), ["b1", "b2"]);
  assert.deepEqual(ids({ query: "b2" }), ["b2"]);
  assert.deepEqual(ids({ state: "PAUSED" }), ["b2"]);
  assert.deepEqual(ids({ brand: "other" }), []);
  assert.deepEqual(ids({ centre: "12.01000, 77.00000" }), ["b2"]);
});
