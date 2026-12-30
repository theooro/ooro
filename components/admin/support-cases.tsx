"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";
import type { CaseKind, CaseStage } from "@/apps/api/src/domain/support-cases";

type Person = { id: string; name: string };
type Case = {
  id: string; stage: CaseStage; raisedAt: string; assignee: Person | null; resolutionNote: string | null;
  driver: { name: string | null; phone: string | null };
  category?: string; type?: string; issueType?: string; description?: string; notes?: string | null;
  latitude?: number | null; longitude?: number | null;
};
type Queue = { cases: Case[]; total: number; staff: Person[] };
type Passenger = { id: string; action: string; status: string; description: string | null; contact: string | null; submittedAt: string | null; displayId: string | null };

const kinds: Array<[CaseKind, string]> = [["safety", "Safety incidents"], ["roadside", "Roadside requests"], ["support", "Support tickets"]];
const label = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/^\w/, letter => letter.toUpperCase());
const control = "mt-1 block min-h-11 w-full rounded border border-neutral-300 bg-white px-3";
const button = "min-h-11 rounded-lg border border-neutral-300 px-4 text-sm hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

async function send<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? (response.status === 403 ? "Your role cannot do this." : "Request failed. Try again."));
  return payload.data as T;
}
const message = (cause: unknown) => cause instanceof Error ? cause.message : "Request failed. Try again.";

export function SupportCasesAdmin({ canPassenger }: { canPassenger: boolean }) {
  const [kind, setKind] = useState<CaseKind>("safety");
  const [view, setView] = useState<"open" | "resolved">("open");
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [assignees, setAssignees] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async (skip = 0) => {
    try {
      const page = await send<Queue>(`/api/admin/support?${new URLSearchParams({ kind, view, skip: String(skip) })}`);
      setQueue(current => skip && current ? { ...page, cases: [...current.cases, ...page.cases] } : page);
      setError("");
    } catch (cause) { setError(message(cause)); }
  }, [kind, view]);
  useEffect(() => { setQueue(null); void load(); }, [load]);

  async function move(row: Case, status: CaseStage) {
    setBusy(row.id); setError("");
    try {
      await send("/api/admin/support", { kind, id: row.id, status, ...(status === "ASSIGNED" ? { assigneeId: assignees[row.id] } : {}), ...(status === "RESOLVED" && notes[row.id] ? { note: notes[row.id] } : {}) });
      await load();
    } catch (cause) { await load(); setError(message(cause)); }
    finally { setBusy(""); }
  }

  return <div className="space-y-7">
    <PageHeader eyebrow="Admin / Operations" title="Support and safety" description="Reports raised by drivers. This queue does not send alerts or call anyone, so check it regularly and contact the driver yourself." />
    <div className="grid max-w-xl gap-3 sm:grid-cols-2">
      <label className="text-sm">Queue<select value={kind} onChange={event => setKind(event.target.value as CaseKind)} className={control}>{kinds.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
      <label className="text-sm">Show<select value={view} onChange={event => setView(event.target.value as "open" | "resolved")} className={control}><option value="open">Waiting or in progress</option><option value="resolved">Resolved</option></select></label>
    </div>
    {kind === "roadside" && <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">No roadside assistance partner is connected. The provider on these requests is a placeholder and nothing is dispatched. Arrange any help yourself and tell the driver what is actually happening.</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error} <button type="button" onClick={() => void load()} className="ml-2 underline">Retry</button></p>}
    {queue === null ? !error && <p role="status">Loading cases…</p> : queue.cases.length ? <div className="space-y-4">
      {queue.cases.map(row => <SectionCard key={row.id} title={label(row.category ?? row.type ?? row.issueType ?? "Report")} description={`${label(row.stage)} · raised ${new Date(row.raisedAt).toLocaleString()} · ${row.driver.name ?? "Unnamed driver"}${row.driver.phone ? ` · ${row.driver.phone}` : ""}`}>
        {(row.description ?? row.notes) && <p className="whitespace-pre-wrap break-words text-sm leading-6 text-neutral-700">{row.description ?? row.notes}</p>}
        {row.latitude != null && row.longitude != null && <p className="mt-2 text-sm">Location reported with the request: {row.latitude}, {row.longitude}</p>}
        <p className="mt-2 text-sm">Assigned to: {row.assignee?.name ?? "nobody"}</p>
        {row.resolutionNote && <p className="mt-2 text-sm">Resolution: {row.resolutionNote}</p>}
        {row.stage === "CREATED" && <div className="mt-5"><button type="button" className={button} disabled={busy === row.id} onClick={() => void move(row, "ACKNOWLEDGED")}>Acknowledge</button></div>}
        {(row.stage === "ACKNOWLEDGED" || row.stage === "ASSIGNED") && <div className="mt-5 flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] text-sm">Assignee<select value={assignees[row.id] ?? ""} onChange={event => setAssignees(current => ({ ...current, [row.id]: event.target.value }))} className={control}><option value="">Choose staff</option>{queue.staff.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
          <button type="button" className={button} disabled={busy === row.id || !assignees[row.id]} onClick={() => void move(row, "ASSIGNED")}>{row.stage === "ASSIGNED" ? "Reassign" : "Assign"}</button>
        </div>}
        {row.stage === "ASSIGNED" && <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 text-sm">What was done<input value={notes[row.id] ?? ""} maxLength={1000} onChange={event => setNotes(current => ({ ...current, [row.id]: event.target.value }))} className={control} /></label>
          <button type="button" className={button} disabled={busy === row.id} onClick={() => void move(row, "RESOLVED")}>Resolve</button>
        </div>}
      </SectionCard>)}
      {queue.cases.length < queue.total && <button type="button" onClick={() => void load(queue.cases.length)} className="text-sm underline">Show more ({queue.cases.length} of {queue.total})</button>}
    </div> : <p className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600">Nothing {view === "open" ? "is waiting" : "has been resolved"} in this queue.</p>}
    {canPassenger && <PassengerRequests />}
  </div>;
}

function PassengerRequests() {
  const [rows, setRows] = useState<Passenger[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try { setRows(await send<Passenger[]>("/api/admin/v1/passenger")); setError(""); }
    catch (cause) { setError(message(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function move(id: string, status: "ACKNOWLEDGED" | "RESOLVED") {
    setBusy(id);
    try { await send("/api/admin/v1/passenger", { id, status }); await load(); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(""); }
  }
  return <SectionCard title="Passenger requests" description="Lost items and issues sent from the QR code on a screen. The 100 most recent open requests.">
    {error && <p role="alert" className="mb-3 text-sm text-red-900">{error} <button type="button" onClick={() => void load()} className="ml-2 underline">Retry</button></p>}
    {rows === null ? !error && <p role="status">Loading passenger requests…</p> : rows.length ? <ul className="divide-y divide-neutral-200">
      {rows.map(row => <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
        <div className="min-w-0"><p className="font-medium">{label(row.action)} · {label(row.status)}{row.submittedAt ? ` · ${new Date(row.submittedAt).toLocaleString()}` : ""}</p>{row.description && <p className="mt-1 break-words text-neutral-700">{row.description}</p>}{row.contact && <p className="mt-1">Contact: {row.contact}</p>}</div>
        <div className="flex gap-2">{row.status === "OPEN" && <button type="button" className={button} disabled={busy === row.id} onClick={() => void move(row.id, "ACKNOWLEDGED")}>Acknowledge</button>}<button type="button" className={button} disabled={busy === row.id} onClick={() => void move(row.id, "RESOLVED")}>Resolve</button></div>
      </li>)}
    </ul> : <p className="text-sm text-neutral-600">No open passenger requests.</p>}
  </SectionCard>;
}
