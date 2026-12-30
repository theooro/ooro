import type { ConnectivityStatus, DeviceHeartbeat, DeviceHealth, HealthIssue, HealthSeverity, PlayerStatus, Screen } from "./types";

export const HEALTH_CONFIG = { onlineThresholdSeconds: 90, offlineThresholdSeconds: 300, storageLowPercent: 20, storageCriticalPercent: 10 } as const;

export function getDeviceConnectivity(lastHeartbeat: string | undefined, now = Date.now()): ConnectivityStatus {
  if (!lastHeartbeat) return "NEVER_CONNECTED";
  const timestamp = new Date(lastHeartbeat).getTime();
  if (!Number.isFinite(timestamp) || timestamp > now) return "NEVER_CONNECTED";
  const age = (now - timestamp) / 1000;
  if (age <= HEALTH_CONFIG.onlineThresholdSeconds) return "ONLINE";
  if (age <= HEALTH_CONFIG.offlineThresholdSeconds) return "STALE";
  return "OFFLINE";
}

export function getStorageHealth(free?: number, total?: number): DeviceHealth["storageHealth"] {
  if (free === undefined || !total || total <= 0) return "UNKNOWN";
  const percent = (free / total) * 100;
  if (percent < HEALTH_CONFIG.storageCriticalPercent) return "CRITICAL";
  if (percent < HEALTH_CONFIG.storageLowPercent) return "LOW";
  return "NORMAL";
}

function issue(code: string, label: string, severity: HealthSeverity, detail: string): HealthIssue { return { code, label, severity, detail }; }

export function deriveHealth(heartbeat?: DeviceHeartbeat, now = Date.now()): DeviceHealth | null {
  if (!heartbeat) return null;
  const connectivity = heartbeat.connectivity ?? getDeviceConnectivity(heartbeat.timestamp, now);
  const storageHealth = getStorageHealth(heartbeat.freeStorageBytes, heartbeat.totalStorageBytes);
  const issues: HealthIssue[] = [];
  if (connectivity === "OFFLINE") issues.push(issue("OFFLINE", "Screen offline", "CRITICAL", "Heartbeat is outside the offline threshold."));
  else if (connectivity === "STALE") issues.push(issue("STALE_HEARTBEAT", "Heartbeat delayed", "WARNING", "The latest heartbeat is outside the normal window."));
  if (storageHealth === "CRITICAL") issues.push(issue("CRITICAL_STORAGE", "Critical storage", "CRITICAL", "Free storage is below the critical threshold."));
  else if (storageHealth === "LOW") issues.push(issue("LOW_STORAGE", "Low storage", "WARNING", "Free storage is below the warning threshold."));
  if (heartbeat.manifestVersion === undefined) issues.push(issue("NO_MANIFEST", "Manifest unavailable", "WARNING", "The device has not reported a manifest version."));
  if (heartbeat.playerState === "ERROR") issues.push(issue("PLAYER_ERROR", "Player error", "CRITICAL", heartbeat.errorMessage || "The player reported an error."));
  if (heartbeat.playerState === "FALLBACK" || heartbeat.playerState === "OFFLINE_PLAYBACK") issues.push(issue("FALLBACK_PLAYBACK", "Cached playback", "INFO", "The screen is playing locally cached content."));
  if (heartbeat.kioskActive === false) issues.push(issue("KIOSK_INACTIVE", "Kiosk inactive", "WARNING", "Managed kiosk mode is not active."));
  if (heartbeat.deviceOwner === false) issues.push(issue("DEVICE_OWNER_MISSING", "Device Owner missing", "WARNING", "The device is not provisioned as Device Owner."));
  return { ...heartbeat, connectivity, storageHealth, issues };
}

export type FleetStatus = "HEALTHY" | "ATTENTION" | "CRITICAL" | "NEVER_CONNECTED";
export interface FleetRow { screen: Screen; status: FleetStatus; connectivity: ConnectivityStatus; storageHealth: DeviceHealth["storageHealth"]; issues: HealthIssue[]; freeBytes?: number; totalBytes?: number }

const bytes = (value: unknown) => value === null || value === undefined || value === "" ? undefined : Number(value);

/** One monitoring row per screen, built from the fleet list so no screen can drop out. */
export function fleetRow(screen: Screen, now = Date.now()): FleetRow {
  const freeBytes = bytes(screen.diagnostics?.storageFreeBytes);
  const totalBytes = bytes(screen.diagnostics?.storageTotalBytes);
  if (!screen.lastHeartbeatAt) {
    const detail = screen.pairingStatus === "PAIRED" ? "Paired, but no heartbeat has been received." : "Not paired, so no heartbeat has been received.";
    return { screen, status: "NEVER_CONNECTED", connectivity: "NEVER_CONNECTED", storageHealth: "UNKNOWN", issues: [issue("NEVER_CONNECTED", "Never connected", "WARNING", detail)] };
  }
  const playerState = screen.diagnostics?.playerState ?? screen.playbackState ?? "READY";
  const health = deriveHealth({
    id: screen.screenId, screenId: screen.screenId, deviceId: screen.deviceId, timestamp: screen.lastHeartbeatAt,
    connectivity: screen.connectivity, appVersion: screen.appVersion ?? "", androidVersion: "", manufacturer: "", model: "",
    networkType: "UNKNOWN", networkConnected: screen.diagnostics?.networkConnected ?? false,
    freeStorageBytes: freeBytes, totalStorageBytes: totalBytes,
    manifestVersion: screen.manifestVersion ?? screen.diagnostics?.manifestVersion ?? undefined,
    playerState: (playerState === "FAILED" ? "ERROR" : playerState) as PlayerStatus,
  }, now)!;
  const status = health.issues.some(item => item.severity === "CRITICAL") ? "CRITICAL" : health.issues.some(item => item.severity === "WARNING") ? "ATTENTION" : "HEALTHY";
  return { screen, status, connectivity: health.connectivity, storageHealth: health.storageHealth, issues: health.issues, freeBytes, totalBytes };
}

export function summarizeFleet(rows: FleetRow[]) {
  const connectivity = (value: ConnectivityStatus) => rows.filter(row => row.connectivity === value).length;
  return { total: rows.length, online: connectivity("ONLINE"), offline: connectivity("OFFLINE"), stale: connectivity("STALE"), neverConnected: connectivity("NEVER_CONNECTED"), critical: rows.filter(row => row.status === "CRITICAL").length, attention: rows.filter(row => row.status === "ATTENTION").length };
}

/** Labels a build only when its version name says so; a plain version proves nothing about signing. */
export function buildLabel(version?: string | null) {
  if (!version) return null;
  if (/debug/i.test(version)) return "Debug build";
  if (/staging/i.test(version)) return "Staging build";
  return /-(rc|alpha|beta|dev|snapshot)\b/i.test(version) ? "Pre-release" : null;
}
