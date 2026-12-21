"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";

type Vehicle = { id: string; registrationNumber: string; type: string; city: string | null; status: string };
type Screen = { id: string; name: string; state: string; vehicle: { registrationNumber: string; type: string }; connectivity: string; lastSeenAt: string | null; connectionMessage: string | null; gps: { state: string; fixTime: string | null; accuracyMeters: number | null; message: string | null } };
type RequestRow = { id: string; requestType: string; status: string; details: { description?: string }; reviewNotes: string | null; scheduledFor: string | null; createdAt: string; history: Array<{ fromStatus: string | null; toStatus: string; note: string | null; actorType: string; createdAt: string }> };
type Workspace = { fleet: { id: string; name: string }; counts: { vehicles: number; drivers: number; screens: number }; vehicles: Vehicle[]; screens: Screen[]; locationPolicy: { coordinatesAvailable: false; message: string } };
const label = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
const date = (value: string | null) => value ? new Date(value).toLocaleString() : "Not reported";

export function FleetWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [requests, setRequests] = useState<RequestRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestType, setRequestType] = useState("SCREEN_INSTALLATION");
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const [workspaceResponse, requestResponse] = await Promise.all([fetch("/api/fleet/workspace", { cache: "no-store" }), fetch("/api/fleet/requests", { cache: "no-store" })]);
      const [workspacePayload, requestPayload] = await Promise.all([workspaceResponse.json(), requestResponse.json()]);
      if (!workspaceResponse.ok) throw new Error(workspacePayload.error?.message ?? "Unable to load fleet workspace.");
      if (!requestResponse.ok) throw new Error(requestPayload.error?.message ?? "Unable to load fleet requests.");
      setWorkspace(workspacePayload.data);
      setRequests(requestPayload.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load fleet workspace."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/fleet/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestType, idempotencyKey: crypto.randomUUID(), details: { description } }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? "Unable to submit request.");
      setDescription(""); setMessage(payload.data.duplicate ? "This request was already received." : "Request submitted. OORO operations will review it."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to submit request."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-7">
    <PageHeader eyebrow="OORO / Fleet workspace" title={workspace?.fleet.name ?? "Fleet overview"} description="Vehicle and screen records assigned to your verified fleet organization." />
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error} <button type="button" onClick={() => void load()} className="ml-2 underline">Retry</button></p>}
    {!workspace ? <p role="status">Loading fleet records…</p> : <>
      <section aria-label="Fleet counts" className="grid gap-3 sm:grid-cols-3">{[["Vehicles", workspace.counts.vehicles], ["Drivers linked through vehicles", workspace.counts.drivers], ["Screens", workspace.counts.screens]].map(([title, count]) => <article key={title} className="rounded-xl border border-neutral-200 bg-white p-5"><p className="text-xs uppercase tracking-wide text-neutral-500">{title}</p><p className="mt-2 text-3xl font-semibold tabular-nums">{count}</p></article>)}</section>
      <SectionCard title="Assigned vehicles" description="Counts are derived from vehicle assignments reviewed by OORO operations.">{workspace.vehicles.length ? <ul className="divide-y divide-neutral-200">{workspace.vehicles.map(vehicle => <li key={vehicle.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span className="font-medium">{vehicle.registrationNumber}</span><span className="text-neutral-600">{vehicle.type} · {vehicle.city ?? "City not recorded"} · {label(vehicle.status)}</span></li>)}</ul> : <p className="text-sm text-neutral-600">No vehicles have been assigned to this fleet yet.</p>}</SectionCard>
      <SectionCard title="Linked screens" description="Connectivity and GPS reporting are shown separately. No coordinates or location history are exposed.">{workspace.screens.length ? <ul className="divide-y divide-neutral-200">{workspace.screens.map(screen => <li key={screen.id} className="space-y-2 py-4"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{screen.name} <span className="text-xs font-normal text-neutral-500">· {screen.vehicle.registrationNumber}</span></span><span className="rounded-full border px-2.5 py-1 text-xs">Connection: {label(screen.connectivity)}</span></div><p className="text-xs text-neutral-600">Last seen: {date(screen.lastSeenAt)} · GPS: {label(screen.gps.state)}{screen.gps.fixTime ? ` · fix ${date(screen.gps.fixTime)}` : ""}{screen.gps.accuracyMeters ? ` · ±${Math.round(screen.gps.accuracyMeters)} m` : ""}</p>{screen.connectionMessage && <p className="text-xs text-amber-800">{screen.connectionMessage}</p>}{screen.gps.message && <p className="text-xs text-amber-800">{screen.gps.message}</p>}</li>)}</ul> : <p className="text-sm text-neutral-600">No screens are linked to assigned vehicles yet.</p>}<p className="mt-4 rounded-lg bg-neutral-50 p-3 text-xs leading-5 text-neutral-600">{workspace.locationPolicy.message}</p></SectionCard>
      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]"><SectionCard title="Request installation or onboarding" description="Submit a request for OORO operations review. Submission does not approve or schedule work."><form onSubmit={submit} className="space-y-4"><label className="block text-sm">Request type<select value={requestType} onChange={event => setRequestType(event.target.value)} className="mt-1 block min-h-11 w-full rounded border border-neutral-300 px-3"><option value="SCREEN_INSTALLATION">Screen installation</option><option value="DRIVER_ONBOARDING">Driver onboarding</option><option value="VEHICLE_ONBOARDING">Vehicle onboarding</option><option value="DEVICE_ISSUE">Device or installation issue</option></select></label><label className="block text-sm">Request details<textarea required minLength={10} maxLength={1000} value={description} onChange={event => setDescription(event.target.value)} className="mt-1 block min-h-28 w-full rounded border border-neutral-300 p-3" /></label>{message && <p role="status" className="text-sm text-green-800">{message}</p>}<button disabled={busy} className="min-h-11 rounded-lg bg-black px-5 text-sm font-medium text-white disabled:opacity-50">{busy ? "Submitting…" : "Submit request"}</button></form></SectionCard>
        <SectionCard title="Your requests" description="Track review, decision, scheduling and completion history.">{requests === null ? <p role="status">Loading requests…</p> : requests.length ? <ul className="space-y-3">{requests.map(row => <li key={row.id} className="rounded-lg border border-neutral-200 p-4"><div className="flex flex-wrap justify-between gap-2"><strong>{label(row.requestType)}</strong><span className="text-xs font-medium">{label(row.status)}</span></div><p className="mt-2 text-sm text-neutral-600">{row.details.description}</p>{row.reviewNotes && <p className="mt-2 text-xs text-neutral-600">Operations note: {row.reviewNotes}</p>}{row.scheduledFor && <p className="mt-2 text-xs">Scheduled: {date(row.scheduledFor)}</p>}<ol aria-label="Request status history" className="mt-3 space-y-1 border-l border-neutral-200 pl-3 text-xs text-neutral-500">{row.history.map((item, index) => <li key={`${item.createdAt}-${index}`}>{label(item.toStatus)} · {date(item.createdAt)}{item.note ? ` · ${item.note}` : ""}</li>)}</ol></li>)}</ul> : <p className="text-sm text-neutral-600">No requests have been submitted.</p>}</SectionCard></section>
    </>}
  </div>;
}
