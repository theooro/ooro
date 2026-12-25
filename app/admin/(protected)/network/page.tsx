"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Drawer, EmptyState, ErrorState, LoadingSkeleton, PageHeader, Tabs } from "@/components/app/app-ui";
import { ConnectivityStatus } from "@/components/admin/admin-ui";
import { AdminRequestError, adminRequest, shortId, vehiclePeople } from "@/lib/admin/fleet";
import type { ConnectivityStatus as Connectivity } from "@/lib/admin/types";

type Place = { id: string; name: string; city: string; depotId?: string | null };
type Vehicle = { id: string; registrationNumber: string; type: string; city: string | null; area: string | null; driverId: string; routeId: string | null; depotId: string | null; fleetOrganizationId: string | null; status: string };
type Screen = { id: string; name: string; vehicleId: string | null; state: string; tags: string[]; connectivity: Connectivity };
type Data = {
  depots: Place[]; routes: Place[]; vehicles: Vehicle[]; screens: Screen[]; fleetOrganizations: { id: string; name: string }[];
  drivers: { id: string; onboardingStatus: string; user: { name: string | null } }[];
  accesses: { driverId: string; vehicleId: string; displayId: string }[];
  shifts: { driverId: string; vehicleId: string; displayId: string }[];
};
type Kind = "vehicle" | "route" | "depot" | "screen";
type Form = Record<string, string>;

const tabs = [{ id: "vehicle", label: "Vehicles" }, { id: "route", label: "Routes" }, { id: "depot", label: "Depots" }, { id: "screen", label: "Screen links" }];
const input = "mt-1 min-h-11 w-full rounded-lg border border-neutral-300 px-3 text-sm";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--brand-yellow)] px-4 text-sm font-semibold text-black disabled:opacity-50";
const secondary = "inline-flex min-h-11 items-center justify-center rounded-lg border border-neutral-300 px-3 text-sm font-medium";
const label = (value: string) => value[0] + value.slice(1).toLowerCase().replaceAll("_", " ");
const asForm = (row: object): Form => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? value.join(",") : value === null || value === undefined ? "" : String(value)]));

function payloadFor(kind: Kind, form: Form) {
  const id = form.id || undefined;
  if (kind === "depot") return { kind, id, name: form.name, city: form.city };
  if (kind === "route") return { kind, id, name: form.name, city: form.city, depotId: form.depotId || null };
  if (kind === "screen") return { kind, id, vehicleId: form.vehicleId || null, state: form.nextState || undefined, tags: (form.tags ?? "").split(",").map(tag => tag.trim()).filter(Boolean) };
  return { kind, id, registrationNumber: form.registrationNumber, driverId: form.driverId, type: form.type, city: form.city, area: form.area, routeId: form.routeId || null, depotId: form.depotId || null, fleetOrganizationId: form.fleetOrganizationId || null };
}

export default function Page() {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<AdminRequestError | null>(null);
  const [kind, setKind] = useState<Kind>("vehicle");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try { setData(await adminRequest<Data>("/api/admin/network")); }
    catch (caught) { setLoadError(caught instanceof AdminRequestError ? caught : new AdminRequestError("Network records are unavailable. Check the connection and retry.", 0)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = (next: Form | null) => { setForm(next); setError(""); setMessage(""); };
  const set = (key: string, value: string) => setForm(current => current && { ...current, [key]: value });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    if (kind === "screen" && !window.confirm("Apply screen configuration and refresh its manifest? Moving a screen to another vehicle withdraws its driver access and ends active shifts.")) return;
    setBusy(true); setError("");
    try {
      await adminRequest("/api/admin/network", payloadFor(kind, form));
      open(null);
      setMessage("Network configuration saved. Refresh affected screen manifests to apply targeting changes.");
      await load();
    } catch (caught) {
      const failed = caught instanceof AdminRequestError ? caught : null;
      setError(failed?.status === 409 && failed.code === "INTERNAL_ERROR" ? "That conflicts with an existing record, such as a registration number already in use." : failed?.message ?? "Could not save. Check the connection and retry.");
    } finally { setBusy(false); }
  }

  const nameOf = (rows: { id: string; name: string }[], id: string | null | undefined, none: string) => rows.find(row => row.id === id)?.name ?? none;
  const needle = search.trim().toLowerCase();
  const matches = (...values: (string | null | undefined)[]) => !needle || values.some(value => value?.toLowerCase().includes(needle));

  function rows(current: Data): ReactNode[] {
    if (kind === "vehicle") return current.vehicles.filter(vehicle => matches(vehicle.registrationNumber, vehicle.city, vehicle.type, vehiclePeople(vehicle, current).registered)).map(vehicle => {
      const people = vehiclePeople(vehicle, current);
      const screens = current.screens.filter(screen => screen.vehicleId === vehicle.id);
      return <Row key={vehicle.id} title={vehicle.registrationNumber} subtitle={`${label(vehicle.type)} · ${vehicle.city || "City not set"} · ${label(vehicle.status)}`}
        facts={[
          ["Screen", screens.length ? screens.map(screen => `${screen.name} · ${shortId(screen.id)}`).join(", ") : "None"],
          ["Registered driver", people.registered ?? "None"],
          ["Fleet owner", nameOf(current.fleetOrganizations, vehicle.fleetOrganizationId, "No verified fleet")],
          ["Relief drivers", people.relief.join(", ") || "None"],
          ["Active shift", people.shiftHolder ?? "No one on shift"],
          ["Route / depot", `${nameOf(current.routes, vehicle.routeId, "No route")} / ${nameOf(current.depots, vehicle.depotId, "No depot")}`],
        ]}
        actions={<button type="button" className={secondary} aria-label={`Edit ${vehicle.registrationNumber}`} onClick={() => open(asForm(vehicle))}>Edit</button>}/>;
    });
    if (kind === "screen") return current.screens.filter(screen => matches(screen.name, screen.id, current.vehicles.find(vehicle => vehicle.id === screen.vehicleId)?.registrationNumber)).map(screen => {
      const vehicle = current.vehicles.find(item => item.id === screen.vehicleId);
      const people = vehicle ? vehiclePeople(vehicle, current) : null;
      const holder = current.shifts.find(shift => shift.displayId === screen.id);
      return <Row key={screen.id} title={screen.name} subtitle={`${shortId(screen.id)} · ${label(screen.state)}`}
        facts={[
          ["Connectivity", <ConnectivityStatus key="status" status={screen.connectivity}/>],
          ["Vehicle", vehicle ? `${vehicle.registrationNumber} · ${label(vehicle.type)} · ${vehicle.city || "City not set"}` : "Unassigned"],
          ["Registered driver", people?.registered ?? "None"],
          ["Active shift", holder ? current.drivers.find(driver => driver.id === holder.driverId)?.user.name || `Driver ${shortId(holder.driverId)}` : "No one on shift"],
        ]}
        actions={<><button type="button" className={secondary} aria-label={`Edit ${screen.name} ${shortId(screen.id)}`} onClick={() => open({ ...asForm(screen), nextState: "" })}>Edit</button><Link className={secondary} href={`/admin/screens/${screen.id}`}>Driver access</Link></>}/>;
    });
    return (kind === "route" ? current.routes : current.depots).filter(place => matches(place.name, place.city)).map(place => <Row key={place.id} title={place.name} subtitle={place.city}
      facts={kind === "route"
        ? [["Depot", nameOf(current.depots, place.depotId, "No depot")], ["Vehicles", current.vehicles.filter(vehicle => vehicle.routeId === place.id).length]]
        : [["Routes", current.routes.filter(route => route.depotId === place.id).length], ["Vehicles", current.vehicles.filter(vehicle => vehicle.depotId === place.id).length]]}
      actions={<button type="button" className={secondary} aria-label={`Edit ${place.name}`} onClick={() => open(asForm(place))}>Edit</button>}/>);
  }

  const visible = data ? rows(data) : [];
  const noun = kind === "screen" ? "screen" : kind;
  const field = (key: string, text: string, required = true) => <label className="block text-sm font-medium">{text}<input required={required} className={input} value={form?.[key] ?? ""} onChange={event => set(key, event.target.value)}/></label>;
  const select = (key: string, text: string, none: string, options: [string, string][], required = false) => <label className="block text-sm font-medium">{text}<select required={required} className={input} value={form?.[key] ?? ""} onChange={event => set(key, event.target.value)}><option value="">{none}</option>{options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>;

  return <div className="space-y-6">
    <PageHeader eyebrow="Admin / Network" title="Vehicles, routes & depots" description="Register vehicles, organise routes and depots, and link screens to vehicles. Routes and depots are optional, including for autos."
      action={kind !== "screen" && <button type="button" disabled={!data} className={primary} onClick={() => open({})}><Plus size={16}/>Add {noun}</button>}/>
    <Tabs items={tabs} active={kind} onChange={id => { setKind(id as Kind); setSearch(""); open(null); }}/>
    {message && <p role="status" className="rounded-lg border border-lime-200 bg-lime-50 px-4 py-3 text-sm text-lime-900">{message}</p>}
    {loadError && <ErrorState title={loadError.denied ? "You do not have access to network records" : "Network records could not be loaded"} description={loadError.message} onRetry={() => void load()}/>}
    {!data ? !loadError && <LoadingSkeleton className="h-64 w-full"/> : <>
      <input aria-label="Search records" placeholder={`Search ${noun}s`} value={search} onChange={event => setSearch(event.target.value)} className="min-h-11 w-full rounded-lg border border-neutral-300 px-3 text-sm sm:max-w-sm"/>
      {visible.length ? <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white">{visible}</ul>
        : <EmptyState title={needle ? `No matching ${noun}s` : `No ${noun}s yet`} description={needle ? "Change the search to see other records." : kind === "screen" ? "Screens appear here once they are registered." : `Add a ${noun} to get started.`}/>}
    </>}

    {data && form && <Drawer title={`${form.id ? "Edit" : "Add"} ${noun}`} onClose={() => open(null)}>
      <form onSubmit={save} className="space-y-4">
        {(kind === "depot" || kind === "route") && <>{field("name", "Name")}{field("city", "City")}</>}
        {kind === "route" && select("depotId", "Depot", "No depot (optional)", data.depots.map(depot => [depot.id, depot.name]))}
        {kind === "vehicle" && <>
          {field("registrationNumber", "Registration number")}
          {select("type", "Vehicle type", "Choose", ["AUTO", "CAB", "BUS"].map(type => [type, label(type)]), true)}
          {field("city", "City")}
          {field("area", "Area", false)}
          {select("driverId", "Registered driver", data.drivers.length ? "Select registered driver" : "No registered drivers", data.drivers.map(driver => [driver.id, `${driver.user.name || "Driver"} · ${shortId(driver.id)} · ${label(driver.onboardingStatus)}`]), true)}
          {!data.drivers.length && <p className="text-xs text-amber-800">A driver registration is required before a vehicle can be saved. <Link href="/admin/drivers" className="font-semibold underline">Review driver registrations</Link></p>}
          {form.id && <p className="text-xs text-neutral-500">Changing the registered driver withdraws driver access for this vehicle and ends its active shift. Relief drivers for rentals are managed on each screen.</p>}
          {select("fleetOrganizationId", "Verified fleet", "No fleet assignment", data.fleetOrganizations.map(fleet => [fleet.id, fleet.name]))}
          {select("routeId", "Route", "No route (optional)", data.routes.map(route => [route.id, route.name]))}
          {select("depotId", "Depot", "No depot (optional)", data.depots.map(depot => [depot.id, depot.name]))}
        </>}
        {kind === "screen" && <>
          <p className="text-sm text-neutral-500">{form.name} · {shortId(form.id)}</p>
          {select("vehicleId", "Installed vehicle", "Unassigned", data.vehicles.map(vehicle => [vehicle.id, vehicle.registrationNumber]))}
          {data.screens.some(screen => screen.id !== form.id && form.vehicleId && screen.vehicleId === form.vehicleId) && <p className="text-xs text-amber-800">This vehicle already has another screen: {data.screens.filter(screen => screen.id !== form.id && screen.vehicleId === form.vehicleId).map(screen => `${screen.name} · ${shortId(screen.id)}`).join(", ")}.</p>}
          {select("nextState", "State", `Keep current (${label(form.state)})`, ["READY", "BLOCKED", "MAINTENANCE", "DISABLED"].map(state => [state, label(state)]))}
          {field("tags", "Tags (comma separated)", false)}
        </>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} onClick={() => open(null)}>Cancel</button>
          <button type="submit" disabled={busy} className={primary}>{busy ? "Saving…" : "Save record"}</button>
        </div>
      </form>
    </Drawer>}
  </div>;
}

function Row({ title, subtitle, facts, actions }: { title: string; subtitle: string; facts: [string, ReactNode][]; actions: ReactNode }) {
  return <li className="space-y-3 px-4 py-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0"><h2 className="break-words text-sm font-semibold">{title}</h2><p className="mt-0.5 text-xs text-neutral-500">{subtitle}</p></div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </div>
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 lg:grid-cols-3">{facts.map(([name, value]) => <div key={name} className="min-w-0"><dt className="app-eyebrow">{name}</dt><dd className="mt-0.5 break-words text-sm">{value}</dd></div>)}</dl>
  </li>;
}
