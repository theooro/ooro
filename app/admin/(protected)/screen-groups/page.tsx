"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, X } from "lucide-react";
import { ConfirmDialog, Drawer, EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/app/app-ui";
import { AdminRequestError, adminRequest, connectivityCounts, shortId } from "@/lib/admin/fleet";
import type { ConnectivityStatus } from "@/lib/admin/types";

type Screen = { id: string; name: string; state: string; vehicleId: string | null; connectivity: ConnectivityStatus; inventoryConfig?: { city?: string | null } | null };
type Group = { id: string; name: string; members: { displayId: string }[] };
type Data = { groups: Group[]; screens: Screen[]; vehicles: { id: string; registrationNumber: string; city?: string | null }[] };
type Draft = { id?: string; name: string; screenIds: string[] };

const input = "min-h-11 w-full rounded-lg border border-neutral-300 px-3 text-sm";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--brand-yellow)] px-4 text-sm font-semibold text-black disabled:opacity-50";
const secondary = "min-h-11 rounded-lg border border-neutral-300 px-3 text-sm font-medium";

function failure(caught: unknown) {
  if (caught instanceof AdminRequestError) return caught.status === 409 && caught.code === "INTERNAL_ERROR" ? new AdminRequestError("A group with this name already exists.", 409) : caught;
  return new AdminRequestError("Screen groups are unavailable. Check the connection and retry.", 0);
}

export default function Page() {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<AdminRequestError | null>(null);
  const [actionError, setActionError] = useState("");
  const [saved, setSaved] = useState("");
  const [search, setSearch] = useState("");
  const [screenSearch, setScreenSearch] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Group | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try { setData(await adminRequest<Data>("/api/admin/scheduler")); } catch (caught) { setLoadError(failure(caught)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  function edit(next: Draft | null) { setDraft(next); setScreenSearch(""); setActionError(""); setSaved(""); }

  async function send(body: unknown, message: string) {
    setBusy(true); setActionError(""); setSaved("");
    try {
      await adminRequest("/api/admin/screen-groups", body);
      setDraft(null); setSaved(message);
      await load();
    } catch (caught) { setActionError(failure(caught).message); } finally { setBusy(false); }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (draft?.name.trim() && !busy) void send({ id: draft.id, name: draft.name.trim(), screenIds: draft.screenIds }, `${draft.name.trim()} saved.`);
  }

  const vehicles = new Map((data?.vehicles ?? []).map(vehicle => [vehicle.id, vehicle]));
  const screens = data?.screens ?? [];
  /** Names repeat, so every screen is shown with its short ID, vehicle and city. */
  const describe = (screen: Screen) => {
    const vehicle = screen.vehicleId ? vehicles.get(screen.vehicleId) : undefined;
    return [shortId(screen.id), vehicle?.registrationNumber ?? "No vehicle", vehicle?.city || screen.inventoryConfig?.city || "City not set", ...(screen.state === "DISABLED" ? ["Disabled"] : [])].join(" · ");
  };
  const groups = (data?.groups ?? []).filter(group => group.name.toLowerCase().includes(search.trim().toLowerCase()));
  const needle = screenSearch.trim().toLowerCase();
  const matches = screens.filter(screen => !needle || `${screen.name} ${screen.id} ${describe(screen)}`.toLowerCase().includes(needle));
  const selected = draft ? screens.filter(screen => draft.screenIds.includes(screen.id)) : [];
  const toggle = (id: string) => draft && setDraft({ ...draft, screenIds: draft.screenIds.includes(id) ? draft.screenIds.filter(value => value !== id) : [...draft.screenIds, id] });

  return <div className="space-y-6">
    <PageHeader eyebrow="Admin / Network" title="Screen groups" description="Group screens for DeviceOS software rollouts and operations. Membership does not change ad delivery: campaigns are assigned directly to compatible screens."
      action={<button type="button" disabled={!data} onClick={() => edit({ name: "", screenIds: [] })} className={primary}><Plus size={16}/>New group</button>} />
    {saved && <p role="status" className="rounded-lg border border-lime-200 bg-lime-50 px-4 py-3 text-sm text-lime-900">{saved}</p>}
    {loadError && <ErrorState title={loadError.denied ? "You do not have access to screen groups" : "Screen groups could not be loaded"} description={loadError.message} onRetry={() => void load()}/>}
    {!data ? !loadError && <LoadingSkeleton className="h-48 w-full"/> : data.groups.length === 0 ? <EmptyState title="No screen groups yet" description="Create a group to target several screens in one software rollout."/> : <>
      <input aria-label="Search groups" placeholder="Search groups" value={search} onChange={event => setSearch(event.target.value)} className={`${input} sm:max-w-sm`}/>
      {groups.length === 0 ? <EmptyState title="No matching groups" description="Change the search to see other groups."/> : <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white">{groups.map(group => {
        const counts = connectivityCounts(group.members.map(member => member.displayId), screens);
        return <li key={group.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{group.name}</h2>
            <p className="mt-1 text-xs text-neutral-500">{counts.total} screen{counts.total === 1 ? "" : "s"} · {counts.online} online · {counts.offline} offline{counts.stale ? ` · ${counts.stale} stale` : ""}{counts.neverConnected ? ` · ${counts.neverConnected} never connected` : ""}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" className={secondary} aria-label={`Edit ${group.name}`} onClick={() => edit({ id: group.id, name: group.name, screenIds: group.members.map(member => member.displayId) })}>Edit</button>
            <button type="button" className={`${secondary} text-red-700`} aria-label={`Delete ${group.name}`} onClick={() => { setActionError(""); setSaved(""); setRemoving(group); }}>Delete</button>
          </div>
        </li>;
      })}</ul>}
    </>}
    {actionError && !draft && <p role="alert" className="text-sm text-red-700">{actionError}</p>}

    {draft && <Drawer title={draft.id ? "Edit group" : "Create a group"} onClose={() => edit(null)}>
      <form onSubmit={save} className="space-y-4">
        <label className="block text-sm font-medium">Group name<input required maxLength={120} autoFocus className={`${input} mt-1`} placeholder="e.g. Bengaluru · Indiranagar" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
        <div>
          <h3 className="text-sm font-semibold">{selected.length} selected</h3>
          {selected.length > 0 && <ul className="mt-2 flex max-h-28 flex-wrap gap-2 overflow-y-auto">{selected.map(screen => <li key={screen.id}><button type="button" onClick={() => toggle(screen.id)} aria-label={`Remove ${screen.name} ${shortId(screen.id)}`} className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 px-2 text-xs">{screen.name} · {shortId(screen.id)}<X size={12}/></button></li>)}</ul>}
        </div>
        <input aria-label="Search screens" placeholder="Search name, ID, vehicle or city" value={screenSearch} onChange={event => setScreenSearch(event.target.value)} className={input}/>
        <div className="max-h-72 overflow-y-auto rounded-lg border border-neutral-200">
          {matches.length === 0 ? <p className="px-3 py-6 text-center text-sm text-neutral-500">{screens.length ? "No screens match that search." : "No screens are registered yet."}</p> : <ul className="divide-y divide-neutral-200">{matches.map(screen => <li key={screen.id}><label className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2"><input type="checkbox" checked={draft.screenIds.includes(screen.id)} onChange={() => toggle(screen.id)}/><span className="min-w-0"><span className="block truncate text-sm font-medium">{screen.name}</span><span className="block truncate text-xs text-neutral-500">{describe(screen)}</span></span></label></li>)}</ul>}
        </div>
        {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} onClick={() => edit(null)}>Cancel</button>
          <button type="submit" disabled={busy || !draft.name.trim()} className={primary}>{busy ? "Saving…" : draft.id ? "Save changes" : "Create group"}</button>
        </div>
      </form>
    </Drawer>}

    {removing && <ConfirmDialog tone="danger" title={`Delete ${removing.name}?`} description="Only the group is deleted. Its screens, campaigns and past rollouts are unchanged." confirmLabel="Delete group" onClose={() => setRemoving(null)} onConfirm={() => { const group = removing; setRemoving(null); void send({ id: group.id, delete: true }, `${group.name} deleted.`); }}/>}
  </div>;
}
