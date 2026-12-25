import assert from "node:assert/strict";
import test from "node:test";
import { screenLayoutContract, type ScreenCapability } from "./screen-layout-contract";

const now = Date.parse("2026-01-01T10:00:00Z");
const ready: ScreenCapability = { appVersion: "0.4.0", lastHeartbeatAt: "2026-01-01T09:59:30Z", supportsSponsoredSlot: true, savedContractVersion: 3, studio: null };
const codes = (value: ScreenCapability) => screenLayoutContract(value, now).issues.map((issue) => issue.code);

test("a current, capable, V3-configured screen has no warnings", () => {
  const result = screenLayoutContract(ready, now);
  assert.deepEqual(result.issues, []);
  assert.equal(result.deliveredContract, 3);
  assert.equal(result.canSaveSponsoredLayout, true);
  assert.equal(result.supportsThreeZone, true);
});

test("each cause of locked sponsored controls is distinguished", () => {
  assert.deepEqual(codes({ ...ready, lastHeartbeatAt: null, appVersion: null, supportsSponsoredSlot: false }), ["NO_HEARTBEAT"]);
  assert.deepEqual(codes({ ...ready, supportsSponsoredSlot: false }), ["SPONSORED_SLOT_NOT_REPORTED"]);
  assert.deepEqual(codes({ ...ready, lastHeartbeatAt: "2026-01-01T08:00:00Z" }), ["STALE_HEARTBEAT"]);
  assert.deepEqual(codes({ ...ready, savedContractVersion: null }), ["NO_SAVED_LAYOUT"]);
  assert.deepEqual(codes({ ...ready, savedContractVersion: 1 }), ["LEGACY_CONFIG"]);
});

test("unsupported players cannot save the sponsored layout", () => {
  assert.equal(screenLayoutContract({ ...ready, supportsSponsoredSlot: false }, now).canSaveSponsoredLayout, false);
  assert.equal(screenLayoutContract({ ...ready, appVersion: "0.3.3" }, now).supportsThreeZone, false);
});

test("an unconfigured screen is delivered the V2 default", () => {
  assert.equal(screenLayoutContract({ ...ready, savedContractVersion: null }, now).deliveredContract, 2);
});

test("an active Layout Studio assignment overrides the zone settings; a pending one does not", () => {
  const studio = { name: "Lobby", revision: 4, mode: "STANDARD", state: "ACTIVE" };
  const active = screenLayoutContract({ ...ready, savedContractVersion: 1, studio }, now);
  assert.equal(active.deliveredContract, 3);
  assert.equal(active.studioOverrides, true);
  assert.deepEqual(active.issues.map((issue) => issue.code), ["STUDIO_OVERRIDE"]);
  const pending = screenLayoutContract({ ...ready, studio: { ...studio, state: "PREPARED" } }, now);
  assert.equal(pending.studioOverrides, false);
  assert.deepEqual(pending.issues.map((issue) => issue.code), ["STUDIO_PENDING"]);
});
