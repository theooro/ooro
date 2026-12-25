import type { Screen } from "./types";

export type OverviewData = {
  total: number; online: number; offline: number; playing: number; idle: number;
  errors: number; activeCampaigns: number; legacyScheduledCampaigns: number;
  pendingCampaigns: number; pendingCreatives: number; playsToday: number; manifestFailures: number;
};
export type FleetFilter = "all" | "online" | "attention" | "unpaired";

export function hasVerifiedPlayback(screen: Screen, now: number) {
  const age = now - new Date(screen.lastHeartbeatAt ?? "").getTime();
  return screen.pairingStatus === "PAIRED" && screen.connectivity === "ONLINE" &&
    screen.playbackState === "PLAYING" && screen.currentCreativeTrust === "VERIFIED_RECENT_PROOF" &&
    age >= -30_000 && age <= 120_000;
}

export function needsAttention(screen: Screen) {
  return screen.pairingStatus === "PAIRED" &&
    (screen.connectivity !== "ONLINE" || ["ERROR", "FAILED"].includes(screen.playbackState ?? ""));
}

export function filterFleet(screens: Screen[], query: string, filter: FleetFilter, area: string, sort: string) {
  const needle = query.trim().toLowerCase();
  const rows = screens.filter(screen => {
    if (needle && ![screen.screenName, screen.screenId, screen.deviceId, screen.vehicleIdentifier, screen.vehicleId, screen.area, screen.city, screen.currentCampaignName].some(value => value?.toLowerCase().includes(needle))) return false;
    if (area && screen.area !== area) return false;
    if (filter === "online") return screen.pairingStatus === "PAIRED" && screen.connectivity === "ONLINE";
    if (filter === "attention") return needsAttention(screen);
    if (filter === "unpaired") return screen.pairingStatus !== "PAIRED";
    return true;
  });
  return rows.sort((a, b) => sort === "name" ? a.screenName.localeCompare(b.screenName, undefined, { numeric: true }) :
    sort === "heartbeat" ? (Date.parse(b.lastHeartbeatAt ?? "") || 0) - (Date.parse(a.lastHeartbeatAt ?? "") || 0) :
      Number(needsAttention(b)) - Number(needsAttention(a)) || a.screenName.localeCompare(b.screenName, undefined, { numeric: true }));
}
