import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildLabel, deriveHealth, fleetRow, getDeviceConnectivity, getStorageHealth, summarizeFleet } from "./health";
import type { DeviceHeartbeat, Screen } from "./types";

const heartbeat: DeviceHeartbeat = { id: "hb", screenId: "screen", deviceId: "device", timestamp: "2026-08-22T19:00:00.000Z", appVersion: "1.0.0", androidVersion: "12", manufacturer: "AOSP", model: "Box", networkType: "WIFI", networkConnected: true, freeStorageBytes: 30, totalStorageBytes: 100, playerState: "PLAYING" };

describe("device connectivity derivation", () => {
  const now = new Date("2026-08-22T19:00:00.000Z").getTime();
  it("uses the configured online, stale, and offline thresholds", () => { assert.equal(getDeviceConnectivity(heartbeat.timestamp, now), "ONLINE"); assert.equal(getDeviceConnectivity(new Date(now - 91_000).toISOString(), now), "STALE"); assert.equal(getDeviceConnectivity(new Date(now - 301_000).toISOString(), now), "OFFLINE"); });
  it("does not treat invalid or future timestamps as an online heartbeat", () => { assert.equal(getDeviceConnectivity("invalid", now), "NEVER_CONNECTED"); assert.equal(getDeviceConnectivity(new Date(now + 1000).toISOString(), now), "NEVER_CONNECTED"); });
  it("distinguishes never connected from offline", () => { assert.equal(getDeviceConnectivity(undefined, now), "NEVER_CONNECTED"); });
});

describe("health derivation", () => {
  it("centralizes storage thresholds", () => { assert.equal(getStorageHealth(25, 100), "NORMAL"); assert.equal(getStorageHealth(19, 100), "LOW"); assert.equal(getStorageHealth(9, 100), "CRITICAL"); });
  it("derives issues from actual device state", () => { const health = deriveHealth({ ...heartbeat, freeStorageBytes: 5, totalStorageBytes: 100, playerState: "OFFLINE_PLAYBACK", kioskActive: false, deviceOwner: false }); assert.ok(health?.issues.some(issue => issue.code === "CRITICAL_STORAGE")); assert.ok(health?.issues.some(issue => issue.code === "FALLBACK_PLAYBACK")); assert.ok(health?.issues.some(issue => issue.code === "KIOSK_INACTIVE")); });
});

describe("fleet monitoring rows", () => {
  const now = new Date("2026-08-22T19:00:00.000Z").getTime();
  const screen: Screen = { screenId: "s1", deviceId: "d1", screenName: "Screen", screenType: "AUTO_SCREEN", city: "Bengaluru", area: "—", createdAt: "2026-08-01T00:00:00.000Z", pairingStatus: "PAIRED" };
  const reporting = (extra: Partial<Screen> = {}): Screen => ({ ...screen, connectivity: "ONLINE", lastHeartbeatAt: new Date(now - 10_000).toISOString(), manifestVersion: 4, diagnostics: { storageFreeBytes: 50, storageTotalBytes: 100, playerState: "PLAYING" }, ...extra });

  it("never reports a screen without a heartbeat as healthy", () => {
    const row = fleetRow({ ...screen, connectivity: "ONLINE" }, now);
    assert.deepEqual([row.status, row.connectivity, row.issues[0]?.code], ["NEVER_CONNECTED", "NEVER_CONNECTED", "NEVER_CONNECTED"]);
  });

  it("counts every monitored screen, including ones that never reported", () => {
    const rows = [reporting(), { ...screen, screenId: "s2" }, reporting({ screenId: "s3", connectivity: "OFFLINE" }), reporting({ screenId: "s4", connectivity: "STALE" })].map(item => fleetRow(item, now));
    assert.deepEqual(summarizeFleet(rows), { total: 4, online: 1, offline: 1, stale: 1, neverConnected: 1, critical: 1, attention: 1 });
  });

  it("treats a full disk as critical and reads storage sent as text", () => {
    const row = fleetRow(reporting({ diagnostics: { storageFreeBytes: "0" as unknown as number, storageTotalBytes: "100" as unknown as number } }), now);
    assert.equal(row.storageHealth, "CRITICAL");
    assert.equal(row.status, "CRITICAL");
  });

  it("raises a failed playback report as a player error", () => {
    assert.equal(fleetRow(reporting({ diagnostics: { playerState: "FAILED" } }), now).status, "CRITICAL");
  });

  it("labels only builds whose version says so", () => {
    assert.equal(buildLabel("0.3.5-debug"), "Debug build");
    assert.equal(buildLabel("0.3.5-staging.1"), "Staging build");
    assert.equal(buildLabel("0.3.5-rc.2"), "Pre-release");
    assert.equal(buildLabel("0.3.5"), null);
    assert.equal(buildLabel(undefined), null);
  });
});
