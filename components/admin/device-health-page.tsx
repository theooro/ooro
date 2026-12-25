"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton, MetricCard, PageHeader } from "@/components/app/app-ui";
import { ConnectivityStatus, HealthBanner, HealthIssueList, HealthSeverityIcon, RelativeTime, StorageStatus } from "./admin-ui";
import { isMockDeviceData, screenRepository } from "@/lib/admin/repositories";
import { buildLabel, fleetRow, summarizeFleet, type FleetRow, type FleetStatus } from "@/lib/admin/health";
import type { DeviceHealth, Screen } from "@/lib/admin/types";

const statusLabels: Record<FleetStatus, string> = { HEALTHY: "Healthy", ATTENTION: "Needs attention", CRITICAL: "Critical", NEVER_CONNECTED: "Never connected" };
const filters = [["", "All screens"], ["CRITICAL", "Critical"], ["ATTENTION", "Needs attention"], ["ONLINE", "Online"], ["OFFLINE", "Offline"], ["STALE", "Stale"], ["NEVER_CONNECTED", "Never connected"], ["HEALTHY", "Healthy"]];
const readable = (value?: string | null) => value ? value[0] + value.slice(1).toLowerCase().replaceAll("_", " ") : "Not reported";

export function DeviceHealthPage() {
  const [screens, setScreens] = useState<Screen[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; status?: number } | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setScreens(await screenRepository.listScreens());
    } catch (caught) {
      setError({ message: caught instanceof Error ? caught.message : "Unable to load device health.", status: (caught as { status?: number }).status });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = (screens ?? []).map(screen => fleetRow(screen));
  const summary = summarizeFleet(rows);
  const needle = search.trim().toLowerCase();
  const visible = rows.filter(({ screen, status, connectivity }) => (!filter || status === filter || connectivity === filter)
    && (!needle || [screen.screenName, screen.screenId, screen.city, screen.vehicleIdentifier].some(value => value?.toLowerCase().includes(needle))));
  const denied = error?.status === 401 || error?.status === 403;

  return <div className="space-y-6">
    <PageHeader eyebrow="Admin / Device Health" title="Device Health" description="Connectivity, playback and storage for every screen in the network, as last reported by each device."
      action={<button type="button" onClick={() => void load()} disabled={loading} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--brand-yellow)] px-4 text-sm font-semibold text-black disabled:opacity-50"><RefreshCw size={15}/>{loading ? "Refreshing…" : "Refresh"}</button>} />
    <HealthBanner mock={isMockDeviceData}/>
    {error && <ErrorState title={denied ? "You do not have access to device health" : "Device health could not be loaded"} description={error.message} onRetry={() => void load()}/>}
    {!screens ? loading && <LoadingSkeleton className="h-64 w-full"/> : <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <MetricCard label="Monitored" value={summary.total}/>
        <MetricCard label="Online" value={summary.online}/>
        <MetricCard label="Offline" value={summary.offline}/>
        <MetricCard label="Critical" value={summary.critical}/>
        <MetricCard label="Needs attention" value={summary.attention}/>
        <MetricCard label="Never connected" value={summary.neverConnected}/>
        <MetricCard label="Stale" value={summary.stale}/>
      </div>
      {rows.length === 0 ? <EmptyState title="No screens to monitor" description="Screens appear here once they are registered. Removed and disabled screens are not monitored."/> : <section aria-label="Fleet health" className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <input aria-label="Search screens" placeholder="Search name, ID, city or vehicle" value={search} onChange={event => setSearch(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 text-sm"/>
          <select aria-label="Filter by health" value={filter} onChange={event => setFilter(event.target.value)} className="min-h-11 rounded-lg border border-neutral-300 px-3 text-sm">{filters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </div>
        <p className="text-xs text-neutral-500">{visible.length} of {rows.length} screens. Removed and disabled screens are not monitored.</p>
        {visible.length ? <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white">{visible.map(row => <HealthRow key={row.screen.screenId} row={row}/>)}</ul> : <EmptyState title="No matching screens" description="Change the search or filter to see other screens."/>}
      </section>}
    </>}
  </div>;
}

function HealthRow({ row }: { row: FleetRow }) {
  const { screen } = row;
  const build = buildLabel(screen.appVersion);
  const details: [string, ReactNode][] = [
    ["Screen ID", <span className="font-mono break-all" key="id">{screen.screenId}</span>],
    ["City", screen.city],
    ["Vehicle", screen.vehicleIdentifier || "Not assigned"],
    ["Network type", readable(screen.networkType === "UNKNOWN" ? null : screen.networkType)],
    ["Player status", readable(screen.diagnostics?.playerState ?? screen.playbackState)],
    ["Storage", row.storageHealth === "UNKNOWN" ? "Not reported" : <StorageStatus key="storage" free={row.freeBytes} total={row.totalBytes}/>],
    ["App version", screen.appVersion ? `${screen.appVersion}${build ? ` · ${build}` : ""}` : "Not reported"],
    ["Manifest version", screen.manifestVersion ? `v${screen.manifestVersion}` : "Not reported"],
    ["GPS", screen.lastLocationAt ? <span key="gps">Last fix <RelativeTime value={screen.lastLocationAt}/></span> : "No GPS fix received"],
  ];
  return <li>
    <details className="group">
      <summary className="grid min-h-16 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto_minmax(0,.8fr)_auto]">
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{screen.screenName}</span>
          <span className="mt-0.5 block truncate text-xs text-neutral-500">{screen.screenId.slice(-8)} · {screen.vehicleIdentifier || "No vehicle"} · {screen.city}{build ? ` · ${build}` : ""}</span>
        </span>
        <span className="flex items-center gap-2 text-xs font-medium"><HealthSeverityIcon severity={row.status === "CRITICAL" ? "CRITICAL" : row.status === "ATTENTION" ? "WARNING" : row.status === "HEALTHY" ? "HEALTHY" : "INFO"}/>{statusLabels[row.status]}</span>
        <span className="hidden md:block"><ConnectivityStatus status={row.connectivity}/></span>
        <span className="hidden text-xs text-neutral-500 md:block"><RelativeTime value={screen.lastHeartbeatAt ?? undefined}/></span>
        <ChevronDown size={16} aria-hidden="true" className="col-start-2 row-start-1 justify-self-end transition group-open:rotate-180 md:col-start-auto md:row-start-auto"/>
      </summary>
      <div className="space-y-4 border-t border-neutral-200 bg-neutral-50 px-4 py-4">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <Detail label="Connectivity"><ConnectivityStatus status={row.connectivity}/></Detail>
          <Detail label="Last heartbeat"><RelativeTime value={screen.lastHeartbeatAt ?? undefined}/></Detail>
          {details.map(([label, value]) => <Detail key={label} label={label}>{value}</Detail>)}
        </dl>
        <div><h3 className="mb-2 text-sm font-semibold">Issues</h3><HealthIssueList health={{ issues: row.issues } as DeviceHealth}/></div>
        <Link href={`/admin/screens/${screen.screenId}`} className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-medium">Open screen</Link>
      </div>
    </details>
  </li>;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="app-eyebrow">{label}</dt><dd className="mt-1 break-words text-sm">{children}</dd></div>;
}
