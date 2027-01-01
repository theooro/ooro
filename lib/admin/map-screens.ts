import { getDeviceConnectivity } from "./health";

export type MapScreen = {
  id: string;
  name: string;
  deviceId?: string;
  state?: string;
  pairingStatus?: string;
  vehicle?: { registrationNumber?: string | null; city?: string | null; area?: string | null; type?: string | null } | null;
  lastLatitude?: number | null;
  lastLongitude?: number | null;
  lastLocationAccuracy?: number | null;
  lastLocationAt?: string | null;
  lastHeartbeatAt?: string | null;
  currentCampaignId?: string | null;
  campaignName?: string | null;
  currentCreativeId?: string | null;
  currentPlaybackState?: string | null;
  manifestVersion?: number | null;
};
export type LocatedScreen = MapScreen & { lastLatitude: number; lastLongitude: number };
export type LocationFreshness = "LIVE" | "STALE" | "NONE";
export const LIVE_LOCATION_MAX_AGE_SECONDS = 15;

export function validCoordinates(screen: MapScreen): screen is LocatedScreen {
  const { lastLatitude: lat, lastLongitude: lng } = screen;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  // 0,0 is what a receiver without a fix reports.
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
}

export const screenConnectivity = (screen: MapScreen, now: number) => getDeviceConnectivity(screen.lastHeartbeatAt ?? undefined, now);

export function locationFreshness(screen: MapScreen, now: number): LocationFreshness {
  if (!validCoordinates(screen)) return "NONE";
  const age = (now - Date.parse(screen.lastLocationAt ?? "")) / 1000;
  // The API accepts a small future timestamp tolerance for device clock skew,
  // but that tolerance is not extra live-location lifetime. Until a sample's
  // observation time is at or before server time, render it as last-known.
  const recent = age >= 0 && age <= LIVE_LOCATION_MAX_AGE_SECONDS;
  return recent && screenConnectivity(screen, now) === "ONLINE" ? "LIVE" : "STALE";
}

const distinct = (values: Array<string | null | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))].sort();

export function mapFilterOptions(screens: MapScreen[]) {
  const campaigns = new Map(screens.flatMap(screen => screen.currentCampaignId ? [[screen.currentCampaignId, screen.campaignName || screen.currentCampaignId] as const] : []));
  return {
    city: distinct(screens.map(screen => screen.vehicle?.city)),
    vehicleType: distinct(screens.map(screen => screen.vehicle?.type)),
    vehicle: distinct(screens.map(screen => screen.vehicle?.registrationNumber)),
    campaign: [...campaigns].sort((a, b) => a[1].localeCompare(b[1])),
  };
}

export function filterMapScreens<T extends MapScreen>(screens: T[], filters: Record<string, string>, search: string, now: number): T[] {
  const query = search.trim().toLowerCase();
  return screens.filter(screen => (!filters.city || screen.vehicle?.city === filters.city)
    && (!filters.status || screenConnectivity(screen, now) === filters.status)
    && (!filters.vehicleType || screen.vehicle?.type === filters.vehicleType)
    && (!filters.vehicle || screen.vehicle?.registrationNumber === filters.vehicle)
    && (!filters.campaign || screen.currentCampaignId === filters.campaign)
    && (!query || [screen.name, screen.deviceId, screen.vehicle?.registrationNumber, screen.vehicle?.city, screen.vehicle?.area, screen.campaignName].some(value => value?.toLowerCase().includes(query))));
}

export function summarizeMapScreens(screens: MapScreen[], now: number) {
  const summary = { total: screens.length, online: 0, offline: 0, live: 0, stale: 0, noLocation: 0 };
  for (const screen of screens) {
    const connectivity = screenConnectivity(screen, now);
    if (connectivity === "ONLINE") summary.online++;
    else if (connectivity !== "STALE") summary.offline++;
    const freshness = locationFreshness(screen, now);
    summary[freshness === "LIVE" ? "live" : freshness === "STALE" ? "stale" : "noLocation"]++;
  }
  return summary;
}

/** Positions (0-100) for the plot used without a map provider, grouping points that would overlap. */
export function clusterPoints(screens: MapScreen[]) {
  const located = screens.filter(validCoordinates);
  if (!located.length) return [];
  const latitudes = located.map(screen => screen.lastLatitude);
  const longitudes = located.map(screen => screen.lastLongitude);
  const midLat = (Math.min(...latitudes) + Math.max(...latitudes)) / 2;
  const midLng = (Math.min(...longitudes) + Math.max(...longitudes)) / 2;
  const shrink = Math.cos(midLat * Math.PI / 180);
  const span = Math.max(Math.max(...latitudes) - Math.min(...latitudes), (Math.max(...longitudes) - Math.min(...longitudes)) * shrink, 0.001);
  const clusters: Array<{ x: number; y: number; screens: LocatedScreen[] }> = [];
  for (const screen of located) {
    const x = 50 + ((screen.lastLongitude - midLng) * shrink / span) * 84;
    const y = 50 - ((screen.lastLatitude - midLat) / span) * 84;
    const near = clusters.find(cluster => Math.hypot(cluster.x - x, cluster.y - y) < 7);
    if (near) near.screens.push(screen);
    else clusters.push({ x, y, screens: [screen] });
  }
  return clusters;
}
