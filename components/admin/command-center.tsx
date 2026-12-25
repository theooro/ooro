"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowDownToLine, ArrowRight, ArrowUpRight, CheckCheck, ChevronLeft, ChevronRight, CircleAlert, Clock3, MapPin, Monitor, MonitorPlay, Plus, Radio, RefreshCw, Search, ShieldCheck, Wifi, X } from "lucide-react";
import { screenRepository } from "@/lib/admin/repositories";
import type { Screen } from "@/lib/admin/types";
import { filterFleet, hasVerifiedPlayback, needsAttention, type FleetFilter, type OverviewData } from "@/lib/admin/command-center";
import { relativeTime } from "@/lib/admin/format";
import "./command-center.css";

type Props = {
  canViewFleet?: boolean; canViewCampaigns?: boolean; canSchedule?: boolean; canManageFleet?: boolean;
  demo?: { overview: OverviewData; screens: Screen[] };
};
type Resource<T> = { data: T | null; error: string; updatedAt: number | null };
const empty = <T,>(): Resource<T> => ({ data: null, error: "", updatedAt: null });
const readable = (value?: string | null) => value ? value.toLowerCase().replaceAll("_", " ") : "Not reported";
const count = (value?: number) => value === undefined ? "—" : value.toLocaleString("en-IN");
const PAGE_SIZE = 6;

function Status({ screen }: { screen: Screen }) {
  const state = screen.pairingStatus !== "PAIRED" ? "UNPAIRED" : screen.connectivity ?? "NEVER_CONNECTED";
  return <span className={`cc-status cc-status-${state.toLowerCase()}`}><span />{readable(state)}</span>;
}

export function CommandCenter({ canViewFleet = true, canViewCampaigns = true, canSchedule = true, canManageFleet = false, demo }: Props) {
  const [overview, setOverview] = useState<Resource<OverviewData>>(empty);
  const [fleet, setFleet] = useState<Resource<Screen[]>>(empty);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [clock, setClock] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [area, setArea] = useState("");
  const [sort, setSort] = useState("attention");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const requestId = useRef(0);
  const busy = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const id = ++requestId.current;
    setLoading(true);
    const overviewRequest = demo ? Promise.resolve(demo.overview) : (async () => {
      const response = await fetch("/api/admin/overview", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const payload = await response.json();
      if (!response.ok) throw Object.assign(new Error(payload.error?.message || "Overview service is unavailable."), { status: response.status });
      if (!payload.data || typeof payload.data.total !== "number") throw new Error("Overview returned an invalid response.");
      return payload.data as OverviewData;
    })();
    const results = await Promise.allSettled([overviewRequest, canViewFleet ? demo ? Promise.resolve(demo.screens) : screenRepository.listScreens({}, AbortSignal.timeout(15000)) : Promise.resolve([])]);
    if (id === requestId.current) {
      if (results.some(result => result.status === "rejected" && [401, 403].includes(result.reason?.status))) {
        setOverview({ ...empty<OverviewData>(), error: "Account access changed. Sign in again or contact OORO." });
        setFleet({ ...empty<Screen[]>(), error: "Fleet access is no longer available." });
        setSelectedId(null); setLoading(false); busy.current = false; return;
      }
      const update = <T,>(result: PromiseSettledResult<T>, previous: Resource<T>): Resource<T> => result.status === "fulfilled" ?
        { data: result.value, error: "", updatedAt: Date.now() } : { ...previous, error: result.reason instanceof Error ? result.reason.message : "Service unavailable. Please retry." };
      setOverview(previous => update(results[0] as PromiseSettledResult<OverviewData>, previous));
      setFleet(previous => update(results[1] as PromiseSettledResult<Screen[]>, previous));
      setClock(Date.now());
      setLoading(false);
    }
    busy.current = false;
  }, [canViewFleet, demo]);

  useEffect(() => {
    const generation = requestId;
    void load();
    return () => { generation.current++; busy.current = false; };
  }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { setClock(Date.now()); if (autoRefresh && !document.hidden) void load(); }, 30000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);
  useEffect(() => {
    if (selectedId && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!selectedId && dialog.current?.open) dialog.current.close();
  }, [selectedId]);

  const screens = useMemo(() => fleet.data ?? [], [fleet.data]);
  const paired = screens.filter(screen => screen.pairingStatus === "PAIRED");
  const online = paired.filter(screen => screen.connectivity === "ONLINE").length;
  const attention = screens.filter(needsAttention).length;
  const verified = paired.filter(screen => hasVerifiedPlayback(screen, clock)).length;
  const filtered = useMemo(() => filterFleet(screens, query, filter, area, sort), [screens, query, filter, area, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const selected = screens.find(screen => screen.screenId === selectedId);
  const data = overview.data;
  const areas = [...new Set(screens.map(screen => screen.area).filter(Boolean))].sort();
  const fleetReady = fleet.data !== null;
  const onlinePercent = paired.length ? Math.round(online / paired.length * 100) : 0;
  const updated = overview.updatedAt && fleet.updatedAt && canViewFleet ? Math.min(overview.updatedAt, fleet.updatedAt) : overview.updatedAt;

  function chooseFilter(value: FleetFilter) { setFilter(value); setPage(0); }
  function closeDetails() { setSelectedId(null); opener.current?.focus(); }
  function exportFleet() {
    const cell = (value: unknown) => `"${String(value ?? "").replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
    const csv = [["Screen", "Vehicle", "Area", "City", "Connectivity", "Pairing", "Playback", "Last heartbeat"], ...filtered.map(screen => [screen.screenName, screen.vehicleIdentifier || screen.vehicleId, screen.area, screen.city, screen.connectivity, screen.pairingStatus, screen.playbackState, screen.lastHeartbeatAt])].map(row => row.map(cell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "ooro-fleet.csv"; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="cc">
    {demo && <div className="cc-demo"><ShieldCheck size={16} />Development preview · Sample data · Operational actions require admin sign-in</div>}
    <header className="cc-heading"><div><p className="cc-eyebrow">WORKSPACE / OVERVIEW</p><h1>Network command center<span>.</span></h1><p>Your network, in focus. Keep every screen moving.</p></div><div className="cc-actions"><button onClick={() => void load()} disabled={loading} className="cc-button"><RefreshCw size={15} className={loading ? "cc-spin" : ""} />{loading ? "Refreshing" : "Refresh"}</button>{canSchedule && <Link href="/admin/campaigns/new" className="cc-button cc-primary"><Plus size={16} />New campaign</Link>}</div></header>

    <div className="cc-sync"><span className={`cc-live-dot ${overview.error || fleet.error ? "cc-dot-warning" : ""}`} /><span>{demo ? "Sample network" : "Network snapshot"}</span><span className="cc-sync-time" role="status">{loading ? "Updating…" : updated ? `Updated ${relativeTime(new Date(updated).toISOString())}` : "Waiting for data"}</span><label><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />Auto-refresh · 30s</label></div>

    {(overview.error || (canViewFleet && fleet.error)) && <div className="cc-error" role="alert"><CircleAlert size={20} /><div><strong>{overview.data || fleet.data ? "Some data could not refresh" : "Unable to load network data"}</strong>{overview.error && <p>Overview: {overview.error}</p>}{canViewFleet && fleet.error && <p>Fleet: {fleet.error}</p>}<p>{overview.data || fleet.data ? "Last successful data stays visible. Counts may be out of date." : "Check the backend connection and retry."}</p></div><button className="cc-button" disabled={loading} onClick={() => void load()}>Retry</button></div>}

    <section className="cc-metrics" aria-label="Network summary">
      <article className="cc-metric cc-metric-lime"><div><span>Fleet online</span><Wifi size={18} /></div><strong>{canViewFleet ? fleetReady ? online : "—" : count(data?.online)}<small>/ {canViewFleet ? fleetReady ? paired.length : "—" : count(data?.total)}</small></strong><p>{canViewFleet && fleetReady ? `${onlinePercent}% of paired screens reachable` : "Latest network connectivity"}</p><div className="cc-meter"><span style={{ width: `${canViewFleet ? onlinePercent : data?.total ? Math.round(data.online / data.total * 100) : 0}%` }} /></div></article>
      <article className="cc-metric"><div><span>Verified playback</span><MonitorPlay size={18} /></div><strong>{canViewFleet ? fleetReady ? count(verified) : "—" : count(data?.playing)}</strong><p><span className="cc-green-dot" />Fresh heartbeat + verified proof</p><small className="cc-footnote">Playing on paired screens now</small></article>
      <article className="cc-metric"><div><span>Active campaigns</span><Radio size={18} /></div><strong>{count(data?.activeCampaigns)}</strong><p>{data ? `${data.pendingCampaigns} awaiting review` : "Loading campaign summary"}</p><small className="cc-footnote">Campaign state; delivery verified separately</small></article>
      <article className="cc-metric"><div><span>Verified plays today</span><CheckCheck size={18} /></div><strong>{count(data?.playsToday)}</strong><p>Completed, valid device reports</p><small className="cc-footnote">Today · Asia/Kolkata</small></article>
    </section>

    <div className="cc-main-grid"><section className="cc-panel cc-fleet" aria-label="Fleet monitor"><div className="cc-panel-heading"><div><p className="cc-eyebrow">ON THE GROUND</p><h2>Fleet monitor <span>{fleetReady && canViewFleet ? screens.length : "—"}</span></h2></div>{canViewFleet && <Link href="/admin/map" className="cc-text-link"><MapPin size={14} />Open map<ArrowUpRight size={14} /></Link>}</div>
      {!canViewFleet ? <div className="cc-empty"><ShieldCheck size={30} /><h3>Fleet access is restricted</h3><p>Your role can see network totals. Screen details require fleet access.</p></div> : <>
        <div className="cc-tabs" role="group" aria-label="Fleet status filters">{([["all", "All screens", screens.length], ["online", "Online", online], ["attention", "Needs attention", attention], ["unpaired", "Unpaired", screens.length - paired.length]] as const).map(([value, label, amount]) => <button key={value} aria-pressed={filter === value} onClick={() => chooseFilter(value)}>{label}<span>{fleetReady ? amount : "—"}</span></button>)}</div>
        <div className="cc-tools"><label className="cc-search"><Search size={16} /><input aria-label="Search fleet" placeholder="Search screen, vehicle, or area…" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} /></label><select aria-label="Filter by area" value={area} onChange={event => { setArea(event.target.value); setPage(0); }}><option value="">All areas</option>{areas.map(item => <option key={item}>{item}</option>)}</select><select aria-label="Sort fleet" value={sort} onChange={event => { setSort(event.target.value); setPage(0); }}><option value="attention">Attention first</option><option value="name">Screen name</option><option value="heartbeat">Latest heartbeat</option></select></div>
        {!fleetReady && loading ? <div className="cc-skeleton" role="status" aria-label="Loading fleet">{[0, 1, 2, 3].map(item => <div key={item} />)}</div> : !fleetReady ? <div className="cc-empty"><CircleAlert size={28} /><h3>Fleet is unavailable</h3><p>Retry to fetch the latest screens.</p></div> : !visible.length ? <div className="cc-empty"><Monitor size={30} /><h3>{screens.length ? "No matching screens" : "Your network starts here"}</h3><p>{screens.length ? "Try another search or clear the filters." : "Add and pair your first screen to monitor its delivery."}</p>{screens.length ? <button className="cc-button" onClick={() => { setQuery(""); setArea(""); chooseFilter("all"); }}>Clear filters</button> : canManageFleet && <Link className="cc-button cc-primary" href="/admin/screens/new">Add a screen<Plus size={15} /></Link>}</div> : <div className="cc-table-wrap"><table><caption className="sr-only">Network screens and their latest reported status</caption><thead><tr><th scope="col">Screen / vehicle</th><th scope="col">Connectivity</th><th scope="col">Playback</th><th scope="col">Last seen</th><th scope="col"><span className="sr-only">Details</span></th></tr></thead><tbody>{visible.map(screen => <tr key={screen.screenId}><td><button className="cc-screen-button" onClick={event => { opener.current = event.currentTarget; setSelectedId(screen.screenId); }}><span className={`cc-screen-icon ${needsAttention(screen) ? "cc-screen-warning" : ""}`}><Monitor size={17} /></span><span><strong>{screen.screenName}</strong><small>{screen.vehicleIdentifier || screen.vehicleId || screen.area || "Unassigned"}</small></span></button></td><td><Status screen={screen} /></td><td><span className="cc-playback">{hasVerifiedPlayback(screen, clock) ? <><span className="cc-green-dot" />Verified playing</> : readable(screen.playbackState)}</span><small className="cc-table-sub">{screen.currentCampaignName || screen.area || "No campaign reported"}</small></td><td><time title={screen.lastHeartbeatAt ?? "No heartbeat"}>{relativeTime(screen.lastHeartbeatAt ?? undefined)}</time></td><td><button className="cc-icon-button" aria-label={`Inspect ${screen.screenName}`} onClick={event => { opener.current = event.currentTarget; setSelectedId(screen.screenId); }}><ArrowUpRight size={17} /></button></td></tr>)}</tbody></table></div>}
        <footer className="cc-table-footer"><span>{filtered.length ? `${safePage * PAGE_SIZE + 1}–${Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of ${filtered.length} screens` : "0 screens"}</span><button onClick={exportFleet} disabled={!filtered.length} className="cc-export"><ArrowDownToLine size={14} />Export CSV</button><div><button className="cc-icon-button" aria-label="Previous page" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}><ChevronLeft size={16} /></button><span>{safePage + 1} / {pages}</span><button className="cc-icon-button" aria-label="Next page" disabled={safePage + 1 >= pages} onClick={() => setPage(safePage + 1)}><ChevronRight size={16} /></button></div></footer>
      </>}
    </section>

    <aside className="cc-side"><section className="cc-panel"><div className="cc-panel-heading"><div><p className="cc-eyebrow">YOUR NEXT MOVE</p><h2>Needs attention</h2></div><CircleAlert size={19} className="cc-amber" /></div><div className="cc-attention-list">
      {canViewFleet && <button onClick={() => { chooseFilter("attention"); document.querySelector<HTMLInputElement>('[aria-label="Search fleet"]')?.focus(); }}><span className="cc-attention-icon"><Wifi size={17} /></span><span><strong>Fleet exceptions</strong><small>Offline, stale, or playback errors</small></span><b>{fleetReady ? attention : "—"}</b><ChevronRight size={15} /></button>}
      {canViewCampaigns && <Link href="/admin/creatives"><span className="cc-attention-icon"><ShieldCheck size={17} /></span><span><strong>Creative reviews</strong><small>Waiting for approval</small></span><b>{count(data?.pendingCreatives)}</b><ChevronRight size={15} /></Link>}
      {canViewFleet && <Link href="/admin/device-health"><span className="cc-attention-icon"><Activity size={17} /></span><span><strong>Manifest failures</strong><small>Inspect device delivery</small></span><b>{count(data?.manifestFailures)}</b><ChevronRight size={15} /></Link>}
      {!canViewFleet && !canViewCampaigns && <p className="cc-restricted-note">Your role has access to aggregate metrics. Open your permitted tools from the sidebar.</p>}
    </div></section>
    <section className="cc-network-note"><div className="cc-note-icon"><Radio size={23} /></div><p className="cc-eyebrow">DELIVERY EVIDENCE</p><h2>Review proof of play</h2><p>Compare acknowledged playback with current device reports.</p>{canViewFleet && <Link href="/admin/proof-of-play">Explore proof of play<ArrowRight size={16} /></Link>}</section>
    </aside></div>

    <section className="cc-bottom"><span><ShieldCheck size={14} />Playback is verified only with a fresh heartbeat and acknowledged proof.</span><span><Clock3 size={14} />All daily totals use IST</span></section>

    <dialog ref={dialog} className="cc-detail" onCancel={closeDetails} onClose={() => { if (selectedId) closeDetails(); }} onClick={event => { if (event.target === event.currentTarget) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeDetails(); } }} aria-labelledby="cc-detail-title">
      {selected && <><div className="cc-detail-heading"><div><p className="cc-eyebrow">SCREEN INSPECTOR</p><h2 id="cc-detail-title">{selected.screenName}</h2></div><button className="cc-icon-button" aria-label="Close screen details" onClick={closeDetails}><X size={20} /></button></div><Status screen={selected} /><div className={`cc-proof ${hasVerifiedPlayback(selected, clock) ? "cc-proof-verified" : ""}`}><MonitorPlay size={22} /><div><strong>{hasVerifiedPlayback(selected, clock) ? "Playback verified" : "Playback not verified"}</strong><p>{hasVerifiedPlayback(selected, clock) ? "Fresh device report with matching proof." : selected.playbackState === "OFFLINE_PLAYBACK" ? "Cached content may continue playing while offline." : "Inspect device health and proof before confirming delivery."}</p></div></div><dl>{[["Screen ID", selected.screenId], ["Vehicle", selected.vehicleIdentifier || selected.vehicleId], ["Location", [selected.area, selected.city].filter(Boolean).join(", ")], ["Pairing", readable(selected.pairingStatus)], ["Playback", readable(selected.playbackState)], ["Campaign", selected.currentCampaignName], ["Creative", selected.currentCreativeName], ["App version", selected.appVersion], ["Last heartbeat", selected.lastHeartbeatAt ? new Date(selected.lastHeartbeatAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST" : "Never received"]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "Not reported"}</dd></div>)}</dl><Link className="cc-button cc-primary" href={`/admin/screens/${encodeURIComponent(selected.screenId)}`}>Open full screen workspace<ArrowRight size={16} /></Link>{demo && <p className="cc-detail-note">Sample screen. Sign in to inspect and manage real devices.</p>}</>}
    </dialog>
  </div>;
}
