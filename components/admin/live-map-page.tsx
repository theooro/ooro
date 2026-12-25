"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";
import { AdminSubnav, ConnectivityStatus, HealthBanner, RelativeTime } from "./admin-ui";
import { isMockDeviceData } from "@/lib/admin/repositories";
import { getDeviceConnectivity } from "@/lib/admin/health";
import type { PublicAdminMapProvider } from "@/lib/admin-map-provider";
import { GoogleAdminMap } from "./google-admin-map";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";

type Marker = { id: string; name: string; vehicle?: { registrationNumber?: string; city?: string; type?: string; routeId?: string; depotId?: string } | null; lastLatitude: number; lastLongitude: number; lastLocationAccuracy?: number; lastLocationAt?: string; lastHeartbeatAt?: string; connectivity?: "ONLINE" | "STALE" | "OFFLINE" | "NEVER_CONNECTED"; currentCampaignId?: string; currentCreativeId?: string; currentPlaybackState?: string; currentPlaybackStartedAt?: string; manifestVersion?: number };
const escapeAttribution = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

const filterLabels: Record<string, string> = { city: "City", status: "Connection status", vehicleType: "Vehicle type", campaign: "Campaign", route: "Route", depot: "Depot" };

export function LiveMapPage() {
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [selected, setSelected] = useState<Marker | null>(null);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<PublicAdminMapProvider | null>(null);
  const [providerError, setProviderError] = useState("");
  const [tileError, setTileError] = useState(false);
  const [googleError, setGoogleError] = useState("");
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/admin/map", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? "Map unavailable");
      if (!Array.isArray(payload.data)) throw new Error("Invalid map response");
      setMarkers(payload.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Map unavailable"); }
    finally { setLoading(false); }
  }, []);

  const loadProvider = useCallback(async () => {
    setProviderError("");
    try {
      const response = await fetch("/api/admin/map-provider", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok || !payload.data || typeof payload.data.configured !== "boolean") throw new Error("Map provider configuration is unavailable.");
      setProvider(payload.data as PublicAdminMapProvider);
    } catch (cause) { setProviderError(cause instanceof Error ? cause.message : "Map provider configuration is unavailable."); }
  }, []);

  const handleGoogleUnavailable = useCallback((message: string) => setGoogleError(message), []);
  const selectMarker = useCallback((marker: Marker) => setSelected(marker), []);

  useEffect(() => {
    void load();
    void loadProvider();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load, loadProvider]);

  const located = useMemo(() => markers.filter(marker => Number.isFinite(marker.lastLatitude) && Number.isFinite(marker.lastLongitude)
    && (!filters.city || marker.vehicle?.city === filters.city)
    && (!filters.status || getDeviceConnectivity(marker.lastHeartbeatAt) === filters.status)
    && (!filters.vehicleType || marker.vehicle?.type === filters.vehicleType)
    && (!filters.campaign || marker.currentCampaignId === filters.campaign)
    && (!filters.route || marker.vehicle?.routeId === filters.route)
    && (!filters.depot || marker.vehicle?.depotId === filters.depot)), [markers, filters]);
  const googleScreens = useMemo(() => located.map(marker => ({ ...marker, connectivity: getDeviceConnectivity(marker.lastHeartbeatAt) })), [located]);

  const mapProvider = provider?.configured ? provider : null;
  return <div className="space-y-7">
    <PageHeader eyebrow="Admin / Network" title="Live map" description="Current screen locations reported by authenticated devices." />
    <HealthBanner mock={isMockDeviceData} />
    <AdminSubnav />
    <div className="grid gap-3 sm:grid-cols-3">{["city", "status", "vehicleType", "campaign", "route", "depot"].map(key => <label key={key} className="text-xs">{filterLabels[key] ?? key}<input aria-label={filterLabels[key] ?? key} value={filters[key] ?? ""} onChange={event => setFilters({ ...filters, [key]: event.target.value })} className="mt-1 block w-full border p-2 text-sm" placeholder={key === "status" ? "ONLINE / OFFLINE" : key} /></label>)}</div>
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <SectionCard title="Screen locations" description="Only screens with a valid recent GPS point appear here.">
        {error ? <p role="alert" className="py-12 text-sm text-red-700">{error} <button onClick={() => void load()} className="underline">Retry</button></p>
          : loading ? <p role="status">Loading live map…</p>
            : <>
              {providerError ? <div role="alert" className="flex min-h-[240px] items-center border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">{providerError} Screen records remain available below.</div>
                : provider === null ? <div role="status" className="flex min-h-[240px] items-center border border-neutral-200 bg-neutral-50 p-5 text-sm text-neutral-700">Checking approved map provider…</div>
                  : !mapProvider ? <div role="status" className="flex min-h-[240px] items-center border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">{provider.message ?? "Approved map provider is not configured."} No map requests were made.</div>
                    : mapProvider.providerType === "google-maps-js" && mapProvider.googleBrowserKey ? <>
                      <div className="relative h-[460px] overflow-hidden border border-neutral-200 sm:h-[560px]">
                        <GoogleAdminMap browserKey={mapProvider.googleBrowserKey} mapId={mapProvider.googleMapId} screens={googleScreens} selectedId={selected?.id} onSelect={selectMarker} onUnavailable={handleGoogleUnavailable} />
                        {googleError && <p role="status" aria-live="polite" className="absolute left-3 right-3 top-3 z-10 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 shadow">{googleError}</p>}
                        {!located.length && <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-sm text-neutral-600">No screen has reported a valid location yet.</p>}
                      </div>
                      <p className="mt-2 text-xs leading-5 text-neutral-600">Google Maps branding and copyright attribution are rendered by the Maps JavaScript API within the map.</p>
                    </> : mapProvider.tileUrlTemplate && mapProvider.attribution ? <>
                      <div className="relative h-[460px] overflow-hidden border border-neutral-200 sm:h-[560px]">
                        <MapContainer center={[20.5, 78.9]} zoom={5} scrollWheelZoom className="h-full w-full">
                          <TileLayer attribution={escapeAttribution(mapProvider.attribution!)} url={mapProvider.tileUrlTemplate!} eventHandlers={{ tileerror: () => setTileError(true), tileload: () => setTileError(false) }} />
                          <FitScreens markers={located} />
                          {located.map(marker => <CircleMarker key={marker.id} center={[marker.lastLatitude, marker.lastLongitude]} radius={selected?.id === marker.id ? 11 : 8} pathOptions={{ color: "#fff", weight: 2, fillColor: getDeviceConnectivity(marker.lastHeartbeatAt) === "ONLINE" ? "#4d7c0f" : "#b91c1c", fillOpacity: 1 }} eventHandlers={{ click: () => setSelected(marker) }}>
                            <Popup><button type="button" className="font-medium" onClick={() => setSelected(marker)}>{marker.name}</button><div className="mt-1 text-xs">{marker.currentPlaybackState ?? "Unknown"}</div></Popup>
                          </CircleMarker>)}
                        </MapContainer>
                        {tileError && <p role="status" aria-live="polite" className="pointer-events-none absolute left-3 right-3 top-3 z-[1000] rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 shadow">Map tiles are unavailable or were blocked by the provider. Stored screen records remain available.</p>}
                        {!located.length && <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-sm text-neutral-600">No screen has reported a valid location yet.</p>}
                      </div>
                      <p className="mt-2 text-xs leading-5 text-neutral-600">Attribution: {mapProvider.attribution}<br />Provider license: {mapProvider.license}</p>
                    </> : <div role="alert" className="flex min-h-[240px] items-center border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">The approved map provider configuration is incomplete. Screen records remain available below.</div>}
              <div className="mt-4 rounded-lg border border-neutral-200 bg-white p-3">
                <h3 className="text-sm font-medium">Screen records</h3>
                <p className="mt-1 text-xs leading-5 text-neutral-600">If map tiles are not configured, blocked, or unavailable, these authenticated screen records remain available without coordinates.</p>
                {located.length ? <ul className="mt-2 divide-y divide-neutral-200">{located.map(marker => <li key={marker.id}><button type="button" onClick={() => setSelected(marker)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><span className="font-medium">{marker.name}</span><span className="text-xs text-neutral-600">{getDeviceConnectivity(marker.lastHeartbeatAt)} · GPS {marker.lastLocationAt ? new Date(marker.lastLocationAt).toLocaleString() : "unavailable"}</span></button></li>)}</ul>
                  : <p className="mt-3 text-sm text-neutral-600">No recent location records match the current filters.</p>}
              </div>
            </>}
      </SectionCard>
      <SectionCard title={selected ? selected.name : "Select a screen"}>{selected ? <div className="space-y-4 text-sm">
        <div className="flex items-center justify-between"><span className="app-eyebrow">Status</span><ConnectivityStatus status={getDeviceConnectivity(selected.lastHeartbeatAt)} /></div>
        <div><p className="app-eyebrow">Vehicle</p><p className="mt-1">{selected.vehicle?.registrationNumber || "—"}</p></div>
        <div><p className="app-eyebrow">Location</p><p className="mt-1 font-mono text-xs">{selected.lastLatitude.toFixed(6)}, {selected.lastLongitude.toFixed(6)}</p><p className="mt-1 text-xs text-neutral-500">GPS <RelativeTime value={selected.lastLocationAt} />{selected.lastLocationAccuracy ? ` · ±${Math.round(selected.lastLocationAccuracy)}m` : ""}</p></div>
        <div><p className="app-eyebrow">Now playing</p><p className="mt-1">{selected.currentPlaybackState || "—"}</p><p className="text-xs text-neutral-500">{selected.currentCampaignId || "No campaign"} · {selected.currentCreativeId || "No creative"}</p></div>
        <div><p className="app-eyebrow">Manifest / heartbeat</p><p className="mt-1">{selected.manifestVersion ? `v${selected.manifestVersion}` : "—"} · <RelativeTime value={selected.lastHeartbeatAt} /></p></div>
        <Link href={`/admin/screens/${selected.id}`} className="inline-block text-xs font-medium underline underline-offset-4">Open screen detail</Link>
      </div> : <p className="text-sm text-neutral-500">Select a marker or screen record to inspect current status and playback.</p>}</SectionCard>
    </div>
  </div>;
}

function FitScreens({ markers }: { markers: Marker[] }) {
  const map = useMap();
  useEffect(() => {
    if (!markers.length) return;
    if (markers.length === 1) map.setView([markers[0].lastLatitude, markers[0].lastLongitude], 13);
    else map.fitBounds(markers.map(marker => [marker.lastLatitude, marker.lastLongitude]), { padding: [30, 30], maxZoom: 13 });
  }, [map, markers]);
  return null;
}
