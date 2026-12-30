"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";

type FleetRequest = { id: string; organizationId: string; requestType: string; status: string; details: { description?: string }; reviewNotes: string | null; scheduledFor: string | null; createdAt: string; organization: { name: string }; history: Array<{ fromStatus: string | null; toStatus: string; note: string | null; actorType: string; createdAt: string }> };
const nextStates: Record<string, string[]> = { SUBMITTED: ["UNDER_REVIEW", "REJECTED"], UNDER_REVIEW: ["APPROVED", "REJECTED"], APPROVED: ["SCHEDULED", "COMPLETED"], SCHEDULED: ["COMPLETED"], REJECTED: [], COMPLETED: [] };
const label = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
export function FleetRequestsAdmin() {
  const [rows, setRows] = useState<FleetRequest[] | null>(null);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [schedules, setSchedules] = useState<Record<string, string>>({});
  const load = useCallback(async (skip = 0) => {
    setError("");
    try { const query = `?${new URLSearchParams({ ...(filter ? { status: filter } : {}), skip: String(skip) })}`; const response = await fetch(`/api/admin/fleet-requests${query}`, { cache: "no-store" }); const payload = await response.json(); if (!response.ok) throw new Error(payload.error?.message ?? "Unable to load fleet requests."); setTotal(payload.total ?? 0); setRows(current => skip ? [...(current ?? []), ...payload.data] : payload.data); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load fleet requests."); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);
  async function update(row: FleetRequest, status: string) {
    setBusy(row.id); setError("");
    try {
      const scheduleValue = schedules[row.id];
      const scheduledFor = status === "SCHEDULED" && scheduleValue ? new Date(scheduleValue).toISOString() : undefined;
      if (status === "SCHEDULED" && !scheduledFor) { setError("Choose a schedule date before scheduling."); return; }
      const response = await fetch("/api/admin/fleet-requests", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: row.id, status, note: notes[row.id] ?? "", scheduledFor }) });
      const payload = await response.json(); if (!response.ok) throw new Error(payload.error?.message ?? "Unable to update request."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update request."); }
    finally { setBusy(""); }
  }
  return <div className="space-y-7"><PageHeader eyebrow="Admin / Operations" title="Fleet requests" description="Review installation and onboarding requests submitted by verified fleet organizations." />
    <label className="block max-w-sm text-sm">Filter by status<select value={filter} onChange={event => setFilter(event.target.value)} className="mt-1 block min-h-11 w-full rounded border border-neutral-300 bg-white px-3"><option value="">All requests</option>{["SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED", "SCHEDULED", "COMPLETED"].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error} <button onClick={() => void load()} className="ml-2 underline">Retry</button></p>}
    {rows !== null && rows.length < total && <button type="button" onClick={() => void load(rows.length)} className="text-sm underline">Show more requests ({rows.length} of {total})</button>}
    {rows === null ? <p role="status">Loading fleet requests…</p> : rows.length ? <div className="space-y-4">{rows.map(row => <SectionCard key={row.id} title={row.organization.name} description={`${label(row.requestType)} · ${label(row.status)} · submitted ${new Date(row.createdAt).toLocaleString()}`}><p className="text-sm leading-6 text-neutral-700">{row.details.description}</p>{row.reviewNotes && <p className="mt-2 text-sm">Latest note: {row.reviewNotes}</p>}<ol aria-label="Request status history" className="mt-4 space-y-1 border-l border-neutral-200 pl-3 text-xs text-neutral-500">{row.history.map((item, index) => <li key={`${row.id}-${index}`}>{label(item.fromStatus ?? "NEW")} → {label(item.toStatus)} · {new Date(item.createdAt).toLocaleString()}{item.note ? ` · ${item.note}` : ""}</li>)}</ol>{nextStates[row.status]?.length ? <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Review note<input value={notes[row.id] ?? ""} onChange={event => setNotes(current => ({ ...current, [row.id]: event.target.value }))} className="mt-1 block min-h-11 w-full rounded border border-neutral-300 px-3" maxLength={500} /></label>{row.status === "APPROVED" && <label className="text-sm">Schedule date<input type="datetime-local" value={schedules[row.id] ?? ""} onChange={event => setSchedules(current => ({ ...current, [row.id]: event.target.value }))} className="mt-1 block min-h-11 w-full rounded border border-neutral-300 px-3" /></label>}</div><div className="flex flex-wrap items-end gap-2">{nextStates[row.status].map(status => <button key={status} disabled={busy === row.id} onClick={() => void update(row, status)} className="min-h-11 rounded-lg border border-neutral-300 px-4 text-sm hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{busy === row.id ? "Saving…" : label(status)}</button>)}</div></div> : <p className="mt-4 text-xs text-neutral-500">This request is closed.</p>}</SectionCard>)}</div> : <p className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600">No fleet requests match this filter.</p>}
  </div>;
}
