"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { EmptyState, ErrorState, LoadingSkeleton, MetricCard, PageHeader, SecondaryButton, SectionCard } from "@/components/app/app-ui";
import { isMockDeviceData } from "@/lib/admin/repositories";
import { clusterPoints, filterMapScreens, locationFreshness, mapFilterOptions, screenConnectivity, summarizeMapScreens, validCoordinates, type LocatedScreen, type LocationFreshness, type MapScreen } from "@/lib/admin/map-screens";
import { connectLiveTracking, mergeLivePositions, type LivePosition, type LiveStatus } from "@/lib/admin/live-tracking";
import type { PublicAdminMapProvider } from "@/lib/admin-map-provider";
import { ConnectivityStatus, HealthBanner, RelativeTime } from "./admin-ui";
import { GoogleAdminMap } from "./google-admin-map";
import { MapLibreAdminMap } from "./maplibre-admin-map";

const escapeAttribution = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const connectivityLabels = { ONLINE: "Online", STALE: "Delayed", OFFLINE: "Offline", NEVER_CONNECTED: "Never connected" } as const;
const freshnessLabels: Record<LocationFreshness, string> = { LIVE: "Live location", STALE: "Last known location, not live", NONE: "No location reported" };
const markerColor = (live: boolean) => live ? "#4d7c0f" : "#a16207";
const mapFrame = "relative h-[360px] overflow-hidden border border-neutral-200 sm:h-[520px]";

type Failure = { status: number; message: string };

export function LiveMapPage() {
  const [screens, setScreens] = useState<MapScreen[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [provider, setProvider] = useState<PublicAdminMapProvider | null>(null);
  const [providerError, setProviderError] = useState("");
  const [tileError, setTileError] = useState(false);
  const [googleError, setGoogleError] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [showMap, setShowMap] = useState<boolean | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const details = useRef<HTMLDivElement>(null);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("connecting");
  const latest = useRef(new Map<string, LivePosition>());

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/map", { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        // Never keep showing locations to a session that lost access.
        if (response.status === 401 || response.status === 403) setScreens(null);
        setFailure({ status: response.status, message: payload?.error?.message ?? "Unable to load live map" });
        return;
      }
      if (!Array.isArray(payload?.data)) throw new Error("Invalid map response");
      // The list may have been read before the newest live update arrived.
      setScreens(mergeLivePositions(payload.data, [...latest.current.values()]));
      setFailure(null);
    } catch (cause) { setFailure({ status: 0, message: cause instanceof Error ? cause.message : "Unable to load live map" }); }
    finally { setNow(Date.now()); }
  }, []);

  const loadProvider = useCallback(async () => {
    setProviderError("");
    try {
      const response = await fetch("/api/admin/map-provider", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok || typeof payload.data?.configured !== "boolean") throw new Error();
      setProvider(payload.data as PublicAdminMapProvider);
    } catch { setProviderError("Map provider configuration could not be loaded."); }
  }, []);

  useEffect(() => {
    void load();
    void loadProvider();
    const timer = setInterval(() => { if (document.hidden) setNow(Date.now()); else void load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load, loadProvider]);

  useEffect(() => {
    const positions = latest.current;
    const disconnect = connectLiveTracking({
      onStatus: setLiveStatus,
      onMessage: message => {
        setNow(Date.now());
        if (message.type === "alive") return;
        if (message.type === "snapshot") positions.clear();
        for (const screen of message.screens) positions.set(screen.id, screen);
        const removed = message.type === "positions" ? message.removed : [];
        for (const id of removed) positions.delete(id);
        setScreens(current => current && mergeLivePositions(current, message.screens, removed));
      },
    });
    return () => { disconnect(); positions.clear(); };
  }, []);
  // A position stops being live by itself after 15 seconds, so the page must notice without new data.
  useEffect(() => {
    if (liveStatus !== "live") return;
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [liveStatus]);

  const select = useCallback((id: string) => {
    setSelectedId(id);
    requestAnimationFrame(() => details.current?.scrollIntoView({ block: "nearest" }));
  }, []);
  const selectScreen = useCallback((screen: { id: string }) => select(screen.id), [select]);

  const all = useMemo(() => screens ?? [], [screens]);
  const options = useMemo(() => mapFilterOptions(all), [all]);
  const summary = summarizeMapScreens(all, now);
  const visible = useMemo(() => filterMapScreens(all, filters, search, now), [all, filters, search, now]);
  const located = useMemo(() => visible.filter(validCoordinates), [visible]);
  const googleScreens = useMemo(() => located.map(screen => ({ ...screen, live: locationFreshness(screen, now) === "LIVE" })), [located, now]);
  const selected = all.find(screen => screen.id === selectedId);

  const configured = provider?.configured ? provider : null;
  const mapShown = showMap ?? Boolean(configured);

  const filterSelect = (key: string, label: string, choices: ReadonlyArray<readonly [string, string]>) => <label className="block text-xs">{label}
    <select aria-label={label} value={filters[key] ?? ""} onChange={event => setFilters({ ...filters, [key]: event.target.value })} className="mt-1 block min-h-11 w-full border p-2 text-sm">
      <option value="">All</option>
      {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  </label>;
  const same = (values: string[]) => values.map(value => [value, value] as const);

  return <div className="space-y-7">
    <PageHeader eyebrow="Admin / Network" title="Live map" description="Screen locations reported by authenticated devices. A location is live only while the screen is online and its GPS fix is no more than 15 seconds old." action={<SecondaryButton onClick={() => { void load(); void loadProvider(); }}>Refresh</SecondaryButton>} />
    <HealthBanner mock={isMockDeviceData} />
    <p className="text-xs text-neutral-600" data-testid="live-status">{liveStatus === "live" ? "Connected: positions update as screens report them." : liveStatus === "connecting" ? "Connecting to live updates. Positions refresh every 30 seconds until then." : "Positions refresh every 30 seconds."}</p>

    {providerError ? <div role="alert" className="border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{providerError} Screen records remain available below. <button type="button" onClick={() => void loadProvider()} className="underline">Retry</button></div>
      : provider && !configured && <div role="status" className="space-y-1 break-words border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <p>{provider.message ?? "No approved map provider is configured."} No map requests were made.</p>
        {Boolean(provider.missing?.length) && <p>Missing variables: <code className="break-all">{provider.missing!.join(", ")}</code></p>}
        {Boolean(provider.invalid?.length) && <p>Invalid variables: <code className="break-all">{provider.invalid!.join(", ")}</code></p>}
      </div>}

    {failure && <ErrorState
      title={failure.status === 401 ? "Your session has ended" : failure.status === 403 ? "Access to screen locations was refused" : screens ? "Showing the last loaded data" : "Live map could not be loaded"}
      description={failure.message}
      onRetry={() => void load()} />}
    {failure?.status === 401 && <Link href="/admin/login?next=/admin/map" className="inline-block text-sm underline">Sign in again</Link>}

    {!screens ? !failure && <div className="space-y-3"><LoadingSkeleton className="h-20 w-full" /><LoadingSkeleton className="h-64 w-full" /></div>
      : !screens.length ? <EmptyState title="No screens registered yet" description="Screens appear here once they are added. Locations follow after a paired device reports GPS." action={<SecondaryButton href="/admin/screens">Open screens</SecondaryButton>} />
        : <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard label="Screens" value={summary.total} />
            <MetricCard label="Online now" value={summary.online} detail={`${summary.offline} offline or never connected`} />
            <MetricCard label="Live locations" value={summary.live} />
            <MetricCard label="Not live" value={summary.stale + summary.noLocation} detail={`${summary.stale} last known, ${summary.noLocation} without GPS`} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs">Search screens
              <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, device, vehicle, area or campaign" className="mt-1 block min-h-11 w-full border p-2 text-sm" />
            </label>
            {filterSelect("city", "City", same(options.city))}
            {filterSelect("status", "Connection status", Object.entries(connectivityLabels).map(([value, text]) => [value, `${text} screens`] as const))}
            {filterSelect("vehicleType", "Vehicle type", same(options.vehicleType))}
            {filterSelect("vehicle", "Vehicle", same(options.vehicle))}
            {filterSelect("campaign", "Campaign", options.campaign)}
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
            <SectionCard title="Screen locations" description={`${visible.length} of ${all.length} screens shown.`}>
              <button type="button" aria-pressed={mapShown} onClick={() => setShowMap(!mapShown)} className="mb-3 min-h-11 border border-neutral-300 px-4 text-sm">{mapShown ? "Hide map" : "Show map"}</button>
              {mapShown && (configured?.providerType === "maplibre-gl-js" && configured.mapLibreStyleUrl && configured.attribution && configured.license ? <>
                <div className={mapFrame}>
                  <MapLibreAdminMap styleUrl={configured.mapLibreStyleUrl} attribution={configured.attribution} screens={located} selectedId={selectedId} now={now} onSelect={selectScreen} onTileError={setTileError} />
                  {tileError && <p role="status" aria-live="polite" className="pointer-events-none absolute left-3 right-3 top-3 z-10 border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow">MapLibre style or tiles are unavailable. Stored screen records remain available.</p>}
                  {!located.length && <NoPoints />}
                </div>
                <p className="mt-2 break-words text-xs leading-5 text-neutral-600">Attribution: {configured.attribution}<br />Provider license: {configured.license}</p>
              </> : configured?.providerType === "google-maps-js" && configured.googleBrowserKey ? <>
                <div className={mapFrame}>
                  <GoogleAdminMap browserKey={configured.googleBrowserKey} mapId={configured.googleMapId} screens={googleScreens} selectedId={selectedId} onSelect={selectScreen} onUnavailable={setGoogleError} />
                  {googleError && <p role="status" aria-live="polite" className="absolute left-3 right-3 top-3 z-10 border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow">{googleError}</p>}
                  {!located.length && <NoPoints />}
                </div>
                <p className="mt-2 text-xs leading-5 text-neutral-600">Google Maps branding and copyright attribution are rendered by the Maps JavaScript API within the map.</p>
              </> : configured?.tileUrlTemplate && configured.attribution ? <>
                <div className={mapFrame}>
                  <MapContainer center={[20.5, 78.9]} zoom={5} scrollWheelZoom className="h-full w-full">
                    <TileLayer attribution={escapeAttribution(configured.attribution)} url={configured.tileUrlTemplate} eventHandlers={{ tileerror: () => setTileError(true), tileload: () => setTileError(false) }} />
                    <FitScreens screens={located} />
                    {located.map(screen => {
                      const live = locationFreshness(screen, now) === "LIVE";
                      return <CircleMarker key={screen.id} center={[screen.lastLatitude, screen.lastLongitude]} radius={selectedId === screen.id ? 11 : 8} pathOptions={{ color: "#fff", weight: 2, fillColor: markerColor(live), fillOpacity: 1 }} eventHandlers={{ click: () => select(screen.id) }}>
                        <Popup><button type="button" className="font-medium" onClick={() => select(screen.id)}>{screen.name}</button><div className="mt-1 text-xs">{freshnessLabels[live ? "LIVE" : "STALE"]}</div></Popup>
                      </CircleMarker>;
                    })}
                  </MapContainer>
                  {tileError && <p role="status" aria-live="polite" className="pointer-events-none absolute left-3 right-3 top-3 z-[1000] border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow">Map tiles are unavailable or were blocked by the provider. Stored screen records remain available.</p>}
                  {!located.length && <NoPoints />}
                </div>
                <p className="mt-2 break-words text-xs leading-5 text-neutral-600">Attribution: {configured.attribution}<br />Provider license: {configured.license}</p>
              </> : <RelativePlot screens={located} selectedId={selectedId} now={now} onSelect={select} />)}
              {mapShown && <p className="mt-1 text-xs text-neutral-600">Green marker: live. Amber marker: last known location, not live.</p>}

              <h3 className="mt-5 text-sm font-medium">Screen records</h3>
              {visible.length ? <ul className="mt-2 max-h-[420px] divide-y divide-neutral-200 overflow-y-auto">{visible.map(screen => {
                const freshness = locationFreshness(screen, now);
                return <li key={screen.id}>
                  <button type="button" aria-current={screen.id === selectedId || undefined} onClick={() => select(screen.id)} className={`flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-2 text-left text-sm ${screen.id === selectedId ? "bg-neutral-100" : ""}`}>
                    <span className="min-w-0 break-words"><span className="font-medium">{screen.name}</span><span className="block text-xs text-neutral-600">{[screen.vehicle?.registrationNumber, screen.vehicle?.city].filter(Boolean).join(" · ") || "No vehicle assigned"}</span></span>
                    <span className="text-xs text-neutral-600">{connectivityLabels[screenConnectivity(screen, now)]} · <span className={freshness === "STALE" ? "font-medium text-amber-800" : ""}>{freshnessLabels[freshness]}</span>{screen.lastLocationAt && <> · GPS <RelativeTime value={screen.lastLocationAt} /></>}</span>
                  </button>
                </li>;
              })}</ul> : <p className="mt-3 text-sm text-neutral-600">No screens match the current search and filters.</p>}
            </SectionCard>
            <div ref={details} data-testid="screen-details" className="min-w-0">
              <SectionCard title={selected ? selected.name : "Select a screen"}>
                {selected ? <ScreenDetails screen={selected} now={now} /> : <p className="text-sm text-neutral-600">Select a marker or screen record to inspect status, location and playback.</p>}
              </SectionCard>
            </div>
          </div>
        </>}
  </div>;
}

function ScreenDetails({ screen, now }: { screen: MapScreen; now: number }) {
  const freshness = locationFreshness(screen, now);
  const connectivity = screenConnectivity(screen, now);
  return <dl className="space-y-4 break-words text-sm">
    <div className="flex items-center justify-between gap-3"><dt className="app-eyebrow">Status</dt><dd><ConnectivityStatus status={connectivity} /></dd></div>
    <div><dt className="app-eyebrow">Vehicle</dt><dd className="mt-1">{screen.vehicle?.registrationNumber || "Not assigned"}</dd>{screen.vehicle && <dd className="text-xs text-neutral-600">{[screen.vehicle.type, screen.vehicle.area, screen.vehicle.city].filter(Boolean).join(" · ")}</dd>}</div>
    <div>
      <dt className="app-eyebrow">Location</dt>
      <dd className={`mt-1 ${freshness === "STALE" ? "font-medium text-amber-800" : ""}`}>{freshnessLabels[freshness]}</dd>
      {validCoordinates(screen) && <><dd className="mt-1 font-mono text-xs">{screen.lastLatitude.toFixed(6)}, {screen.lastLongitude.toFixed(6)}</dd>
        <dd className="mt-1 text-xs text-neutral-600">GPS {screen.lastLocationAt ? <RelativeTime value={screen.lastLocationAt} /> : "time unknown"}{screen.lastLocationAccuracy != null ? ` · ±${Math.round(screen.lastLocationAccuracy)}m` : ""}</dd></>}
    </div>
    <div><dt className="app-eyebrow">Last heartbeat</dt><dd className="mt-1">{screen.lastHeartbeatAt ? <RelativeTime value={screen.lastHeartbeatAt} /> : "Never"}</dd></div>
    <div><dt className="app-eyebrow">{connectivity === "ONLINE" ? "Reported playback" : "Last reported playback"}</dt><dd className="mt-1">{screen.currentPlaybackState || "Not reported"}</dd><dd className="text-xs text-neutral-600">{screen.campaignName || screen.currentCampaignId || "No campaign"} · {screen.currentCreativeId || "No creative"}</dd></div>
    <div><dt className="app-eyebrow">Manifest</dt><dd className="mt-1">{screen.manifestVersion ? `v${screen.manifestVersion}` : "Not reported"}</dd></div>
    <Link href={`/admin/screens/${screen.id}`} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">Open screen detail</Link>
  </dl>;
}

const NoPoints = () => <p className="pointer-events-none absolute inset-x-0 top-1/2 z-[500] px-4 text-center text-sm text-neutral-600">No screen has reported a valid location yet.</p>;

/** Works without any map provider: relative positions only, no basemap and no external requests. */
function RelativePlot({ screens, selectedId, now, onSelect }: { screens: LocatedScreen[]; selectedId: string; now: number; onSelect: (id: string) => void }) {
  return <>
    <div role="group" aria-label="Relative screen positions" className={`${mapFrame} bg-neutral-50`}>
      {clusterPoints(screens).map(cluster => {
        const current = cluster.screens.findIndex(screen => screen.id === selectedId);
        const next = cluster.screens[(current + 1) % cluster.screens.length];
        const live = cluster.screens.every(screen => locationFreshness(screen, now) === "LIVE");
        const label = cluster.screens.map(screen => screen.name).join(", ");
        return <button key={cluster.screens[0].id} type="button" title={label} aria-label={cluster.screens.length > 1 ? `${cluster.screens.length} screens: ${label}` : label} onClick={() => onSelect(next.id)} className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center" style={{ left: `${cluster.x}%`, top: `${cluster.y}%` }}>
          <span className="flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold" style={{ background: markerColor(live), color: "#fff", outline: current >= 0 ? "3px solid #090b0a" : "2px solid #fff" }}>{cluster.screens.length > 1 ? cluster.screens.length : ""}</span>
        </button>;
      })}
      {!screens.length && <NoPoints />}
    </div>
    <p className="mt-2 text-xs text-neutral-600">Relative positions only, north at the top. This is not a street map.</p>
  </>;
}

function FitScreens({ screens }: { screens: LocatedScreen[] }) {
  const map = useMap();
  const latest = useRef(screens);
  latest.current = screens;
  // Refit only when the set of screens changes, so polling does not undo the user's pan and zoom.
  const key = screens.map(screen => screen.id).join();
  useEffect(() => {
    const points = latest.current.map(screen => [screen.lastLatitude, screen.lastLongitude] as [number, number]);
    if (points.length === 1) map.setView(points[0], 13);
    else if (points.length > 1) map.fitBounds(points, { padding: [30, 30], maxZoom: 13 });
  }, [map, key]);
  return null;
}
