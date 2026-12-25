import assert from "node:assert/strict";
import test from "node:test";
import { auditRange, istToIso } from "./audit-range";

// 20:00 UTC on 31 Dec is already 01:30 on 1 Jan in India.
const now = new Date("2025-12-31T20:00:00Z");

test("presets use India Standard Time day boundaries", () => {
  assert.deepEqual(auditRange("today", now), { from: "2026-01-01T00:00", to: "2026-01-01T23:59" });
  assert.deepEqual(auditRange("yesterday", now), { from: "2025-12-31T00:00", to: "2025-12-31T23:59" });
  assert.deepEqual(auditRange("7d", now), { from: "2025-12-26T00:00", to: "2026-01-01T23:59" });
  assert.deepEqual(auditRange("30d", now), { from: "2025-12-03T00:00", to: "2026-01-01T23:59" });
  assert.deepEqual(auditRange("all", now), { from: "", to: "" });
});

test("IST inputs convert to UTC and the end includes its whole minute", () => {
  assert.equal(istToIso("2026-01-01T00:00"), "2025-12-31T18:30:00.000Z");
  assert.equal(istToIso("2026-01-01T23:59", true), "2026-01-01T18:29:59.999Z");
});
