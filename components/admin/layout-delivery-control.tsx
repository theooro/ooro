"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState, ErrorState, LoadingSkeleton, SectionCard, StatusBadge } from "@/components/app/app-ui";
import { readLayoutResponse, screenDeliveryState, type LayoutAssignmentRow, type ScreenDeliveryState } from "@/lib/admin/layout-studio-model";

type Assignment = LayoutAssignmentRow & { id: string; display: { id: string }; compatibility: { status?: string; acknowledgedAt?: string; errorCode?: string } };
type Screen = { id: string; name: string; registrationNumber: string | null; city: string | null; appVersion: string | null; lastHeartbeatAt: string | null; connectivity: string; unmet: Array<{ code: string; label: string }>; current: { layoutId: string; layoutName: string; revision: number; status: string } | null };
type Data = { liveAssignmentEnabled: boolean; total: number; pageSize: number; screens: Screen[]; assignments: Assignment[] };
const stateLabel: Record<ScreenDeliveryState, string> = { INCOMPATIBLE: "Incompatible", READY: "Compatible", PENDING: "Pending", APPLIED: "Applied", FAILED: "Failed", ROLLED_BACK: "Rolled back", REPLACED: "Replaced" };
const control = "min-h-11 min-w-0 rounded-lg border border-neutral-300 bg-white px-3 text-sm disabled:opacity-40";

export function LayoutDeliveryControl({ layoutId, versions, canPublish }: { layoutId: string; versions: Array<{ id: string; revision: number }>; canPublish: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const [filter, setFilter] = useState("ALL");
  const [revision, setRevision] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const screens = await fetch(`/api/admin/layout-studio/screens?${new URLSearchParams({ search, skip: String(skip) })}`, { cache: "no-store" }).then(response => readLayoutResponse<Omit<Data, "assignments">>(response));
      const ids = (screens.data.screens ?? []).map(screen => screen.id).join(",");
      const history = ids ? await fetch(`/api/admin/layout-studio/${layoutId}/assignments?displayIds=${ids}`, { cache: "no-store" }).then(response => readLayoutResponse<{ assignments: Assignment[] }>(response)) : { data: { assignments: [] as Assignment[] } };
      if (!Array.isArray(screens.data.screens) || !Array.isArray(history.data.assignments)) throw new Error("Invalid screen synchronization response.");
      // An earlier search can answer after a later one.
      if (request !== latest.current) return;
      if (skip && skip >= screens.data.total) return setSkip(0);
      setData({ ...screens.data, assignments: history.data.assignments }); setLoadError("");
    } catch (error) { if (request === latest.current) setLoadError(error instanceof Error ? error.message : "Screen synchronization status unavailable."); }
  }, [layoutId, search, skip]);
  // Arriving from a screen's detail page preselects that screen, once.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("screenId");
    if (requested) setSelected([requested]);
  }, []);
  useEffect(() => {
    void refresh(); const timer = window.setInterval(() => void refresh(), 10000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const screens = (data?.screens ?? []).map(screen => {
    const history = data!.assignments.filter(row => row.display.id === screen.id);
    const desired = history.find(row => row.state === "ACTIVE");
    const applied = history.find(row => row.compatibility.status === "APPLIED");
    return { ...screen, desired, applied, delivery: screenDeliveryState(screen.unmet, history) };
  });
  const assignable = canPublish && data?.liveAssignmentEnabled === true;
  const chosen = selected.filter(id => !screens.some(screen => screen.id === id && screen.unmet.length));
  const shown = screens.filter(screen => filter === "ALL" || (filter === "COMPATIBLE" && !screen.unmet.length) || (filter === "INCOMPATIBLE" && screen.unmet.length > 0) || (filter === "ASSIGNED" && screen.desired))
    .sort((a, b) => Number(Boolean(b.desired)) - Number(Boolean(a.desired)) || a.unmet.length - b.unmet.length);
  const target = versions.find(version => version.id === revision) ?? versions[0];

  async function assign() {
    if (!target || !window.confirm(`Assign revision ${target.revision} to ${chosen.length} screen(s)? It replaces their current layout assignment.`)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/layout-studio/${layoutId}/assign`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ revisionId: target.id, displayIds: chosen }) });
      const result = await readLayoutResponse<{ assignments: unknown[] }>(response);
      setMessage(`Revision queued for ${result.data.assignments.length} screen(s). Each stays Pending until the device acknowledges it.`);
      setSelected([]); await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Layout assignment failed."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Live layout delivery" className="space-y-3 border-t border-neutral-200 p-3 sm:p-5">
    <SectionCard title="Screen synchronization" description="Pick compatible screens, assign a published revision, then wait for each device to acknowledge it. To roll back, assign an earlier revision.">
      <div className="space-y-3 text-sm">
        {data && !data.liveAssignmentEnabled && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">Live assignment is switched off. An operator must set OORO_LIVE_LAYOUTS_ENABLED=true on the API service and restart it.</p>}
        {!canPublish && <p className="rounded-lg border border-neutral-200 px-3 py-2 text-neutral-600">Only a Super Admin can assign layouts to screens.</p>}
        {loadError && <ErrorState title="Screen status unavailable" description={loadError} onRetry={() => void refresh()}/>}
        {!data ? !loadError && <LoadingSkeleton className="h-24 w-full"/> : !data.total && !search.trim() ? <EmptyState title="No screens yet" description="Add and pair a screen before assigning a layout."/> : <>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search screens" placeholder="Search name, vehicle or city" value={search} onChange={event => { setSearch(event.target.value); setSkip(0); }} className={`${control} flex-1 basis-56`}/>
            <select aria-label="Screen filter" value={filter} onChange={event => setFilter(event.target.value)} className={control}><option value="ALL">All screens</option><option value="COMPATIBLE">Compatible</option><option value="INCOMPATIBLE">Incompatible</option><option value="ASSIGNED">Assigned this layout</option></select>
            <button type="button" disabled={!assignable} onClick={() => setSelected(shown.filter(screen => !screen.unmet.length).map(screen => screen.id).slice(0, 200))} className={control}>Select compatible on this page</button>
            {selected.length > 0 && <button type="button" onClick={() => setSelected([])} className={control}>Clear selection</button>}
          </div>
          <ul className="max-h-[480px] divide-y divide-neutral-200 overflow-y-auto rounded-lg border border-neutral-200">
            {shown.map(screen => <li key={screen.id} className="flex gap-3 p-3">
              <input type="checkbox" aria-label={`Select ${screen.name}`} disabled={!assignable || screen.unmet.length > 0} checked={chosen.includes(screen.id)} onChange={event => setSelected(ids => event.target.checked ? [...ids, screen.id] : ids.filter(id => id !== screen.id))} className="mt-1"/>
              <div className="min-w-0 flex-1 break-words">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{screen.name}</span><StatusBadge tone={screen.delivery === "APPLIED" ? "yellow" : "neutral"}>{stateLabel[screen.delivery]}</StatusBadge>{screen.connectivity !== "ONLINE" && <StatusBadge>{screen.connectivity.toLowerCase()}</StatusBadge>}</div>
                <p className="mt-1 text-xs text-neutral-500">{[screen.registrationNumber, screen.city, `player ${screen.appVersion ?? "unreported"}`, `last heartbeat ${screen.lastHeartbeatAt ? new Date(screen.lastHeartbeatAt).toLocaleString() : "never"}`].filter(Boolean).join(" · ")}</p>
                {screen.unmet.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-amber-800">{screen.unmet.map(item => <li key={item.code}>{item.label}</li>)}</ul>}
                {screen.desired && <p className="mt-1 text-xs">Desired revision {screen.desired.revision.revision} · Applied {screen.applied?.revision.revision ?? "unreported"} · {screen.desired.compatibility.acknowledgedAt ? `acknowledged ${new Date(screen.desired.compatibility.acknowledgedAt).toLocaleString()}` : "awaiting acknowledgement"}{screen.desired.compatibility.errorCode ? ` · ${screen.desired.compatibility.errorCode.replaceAll("_", " ").toLowerCase()}` : ""}</p>}
                {screen.current && screen.current.layoutId !== layoutId && <p className="mt-1 text-xs text-neutral-500">Currently assigned: {screen.current.layoutName} revision {screen.current.revision} ({screen.current.status.toLowerCase()})</p>}
              </div>
            </li>)}
            {!shown.length && <li className="p-4 text-neutral-500">No screens match this search or filter.</li>}
          </ul>
          {data.total > data.pageSize && <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500"><button type="button" disabled={!skip} onClick={() => setSkip(skip - data.pageSize)} className={control}>Previous</button><span>{skip + 1}–{skip + data.screens.length} of {data.total} screens. The filter applies to this page.</span><button type="button" disabled={skip + data.pageSize >= data.total} onClick={() => setSkip(skip + data.pageSize)} className={control}>Next</button></div>}
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Delivery revision" value={target?.id ?? ""} onChange={event => setRevision(event.target.value)} className={control}>{versions.map(version => <option key={version.id} value={version.id}>Revision {version.revision}</option>)}</select>
            <button type="button" disabled={!assignable || busy || !chosen.length || chosen.length > 200 || !target} onClick={() => void assign()} className="min-h-11 rounded-lg bg-[#dfff00] px-4 text-sm font-semibold text-black disabled:opacity-40">{busy ? "Assigning…" : `Assign to ${chosen.length} screen(s)`}</button>
          </div>
        </>}
        <p role="status" className="break-words">{message}</p>
      </div>
    </SectionCard>
  </section>;
}
