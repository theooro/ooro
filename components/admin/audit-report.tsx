"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Drawer, EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/app/app-ui";
import { auditRange, istToIso, type AuditPreset } from "@/lib/admin/audit-range";
import { exactTime } from "@/lib/admin/format";

type AuditEvent = { id: string; createdAt: string; action: string; label: string; entityType: string | null; entityId: string | null; entityName: string | null; actorId: string | null; actorName: string | null; actorRole: string | null };
type AuditDetail = AuditEvent & { before: unknown; after: unknown };
type Options = { actors: Array<{ id: string; name: string; role: string }>; entities: Array<{ id: string; type: string; name: string }> };
type Filters = { search: string; category: string; preset: AuditPreset; from: string; to: string; actorId: string; entityId: string };

const EMPTY: Filters = { search: "", category: "", preset: "all", from: "", to: "", actorId: "", entityId: "" };
const PAGE = 50;
const categories = [["CAMPAIGNS", "Campaigns"], ["SCREENS", "Screens"], ["PRICING", "Pricing"], ["HIRING", "Hiring"], ["PEOPLE", "People and support"], ["DEVICEOS", "DeviceOS"], ["ADMIN", "Admin and layout"], ["OTHER", "Other"]];
const presets: Array<[AuditPreset, string]> = [["all", "Any time"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["custom", "Custom range"]];
const fieldClass = "mt-1.5 block min-h-11 w-full min-w-0 rounded-lg border border-neutral-300 bg-white px-3 text-sm font-normal";
const secondaryButton = "min-h-11 rounded-lg border border-neutral-300 px-4 text-sm font-semibold disabled:opacity-50";

const words = (value: string) => value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase().replace(/^\w/, (letter) => letter.toUpperCase());
const target = (event: AuditEvent) => event.entityName ?? (event.entityType ? `${words(event.entityType)}${event.entityId ? ` …${event.entityId.slice(-8)}` : ""}` : "System");
const actor = (event: AuditEvent) => event.actorName ?? (event.actorRole ? words(event.actorRole) : "System");
const when = (iso: string) => `${exactTime(iso, "Asia/Kolkata")} IST`;

async function call<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.location.assign("/admin/login");
    throw new Error(response.status === 403 ? "Your role is not authorized to view the audit log." : body?.error?.message ?? "Unable to load audit events.");
  }
  return body.data as T;
}

export function AuditReport() {
  const [input, setInput] = useState<Filters>(EMPTY);
  const [query, setQuery] = useState<{ filters: Filters; skip: number; attempt: number }>({ filters: EMPTY, skip: 0, attempt: 0 });
  const [items, setItems] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState("");
  const [options, setOptions] = useState<Options>({ actors: [], entities: [] });
  const [entitySearch, setEntitySearch] = useState("");
  const [optionsError, setOptionsError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AuditDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const { filters, skip } = query;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ skip: String(query.skip) });
    for (const key of ["search", "category", "actorId", "entityId"] as const) if (query.filters[key]) params.set(key, query.filters[key]);
    if (query.filters.from) params.set("from", istToIso(query.filters.from));
    if (query.filters.to) params.set("to", istToIso(query.filters.to, true));
    setItems(null); setError("");
    call<AuditEvent[]>(`/api/admin/audit-log?${params}`, controller.signal).then(setItems).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setOptionsError("");
      call<Options>(`/api/admin/audit-log/options?entity=${encodeURIComponent(entitySearch.trim())}`, controller.signal).then(setOptions).catch(() => { if (!controller.signal.aborted) setOptionsError("Name lists could not be loaded. Other filters still work."); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [entitySearch]);

  useEffect(() => {
    setDetail(null); setDetailError("");
    if (!openId) return;
    const controller = new AbortController();
    call<AuditDetail>(`/api/admin/audit-log/${openId}`, controller.signal).then(setDetail).catch((cause) => { if (!controller.signal.aborted) setDetailError(cause.message); });
    return () => controller.abort();
  }, [openId]);

  const set = (change: Partial<Filters>) => setInput((current) => ({ ...current, ...change }));
  const apply = (next: Filters) => setQuery((current) => ({ filters: { ...next, search: next.search.trim(), entityId: next.entityId.trim() }, skip: 0, attempt: current.attempt + 1 }));
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); apply(input); }
  function clear() { setInput(EMPTY); setEntitySearch(""); apply(EMPTY); }
  const changed = JSON.stringify(input) !== JSON.stringify(EMPTY) || JSON.stringify(filters) !== JSON.stringify(EMPTY);

  return <div className="space-y-5">
    <PageHeader eyebrow="Admin / Operations" title="Audit log" description="An unchangeable record of operational actions. Sensitive values and credentials are never shown." />
    <form onSubmit={submit} className="grid gap-3 rounded-xl border border-neutral-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-4">
      <label className="min-w-0 text-sm font-medium">Search events<input type="search" aria-label="Search audit events" value={input.search} maxLength={80} onChange={(event) => set({ search: event.target.value })} placeholder="e.g. enrollment" className={fieldClass} /></label>
      <label className="min-w-0 text-sm font-medium">Category<select aria-label="Audit category" value={input.category} onChange={(event) => set({ category: event.target.value })} className={fieldClass}><option value="">All categories</option>{categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="min-w-0 text-sm font-medium">Performed by<select aria-label="Audit actor" value={input.actorId} onChange={(event) => set({ actorId: event.target.value })} className={fieldClass}><option value="">Anyone</option>{options.actors.map((item) => <option key={item.id} value={item.id}>{item.name} · {words(item.role)}</option>)}</select></label>
      <label className="min-w-0 text-sm font-medium">Date<select aria-label="Audit date preset" value={input.preset} onChange={(event) => { const preset = event.target.value as AuditPreset; set(preset === "custom" ? { preset } : { preset, ...auditRange(preset) }); }} className={fieldClass}>{presets.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="min-w-0 text-sm font-medium">From (IST)<input aria-label="Audit date from" type="datetime-local" value={input.from} onChange={(event) => set({ from: event.target.value, preset: "custom" })} className={fieldClass} /></label>
      <label className="min-w-0 text-sm font-medium">To (IST)<input aria-label="Audit date to" type="datetime-local" value={input.to} min={input.from || undefined} onChange={(event) => set({ to: event.target.value, preset: "custom" })} className={fieldClass} /></label>
      <label className="min-w-0 text-sm font-medium">Find a record by name<input type="search" aria-label="Audit target name search" value={entitySearch} maxLength={80} onChange={(event) => setEntitySearch(event.target.value)} placeholder="Screen, campaign, person…" className={fieldClass} /></label>
      <label className="min-w-0 text-sm font-medium">Record<select aria-label="Audit target" value={options.entities.some((item) => item.id === input.entityId) ? input.entityId : ""} onChange={(event) => set({ entityId: event.target.value })} className={fieldClass}><option value="">{entitySearch.trim().length < 2 ? "Type a name first" : options.entities.length ? "Any record" : "No matching names"}</option>{options.entities.map((item) => <option key={`${item.type}:${item.id}`} value={item.id}>{item.name} · {words(item.type)}</option>)}</select></label>
      <details className="min-w-0 sm:col-span-2"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">Filter by record ID</summary><label className="block text-sm font-medium">Record ID<input aria-label="Audit target entity ID" autoComplete="off" value={input.entityId} maxLength={128} onChange={(event) => set({ entityId: event.target.value })} className={fieldClass} /></label></details>
      <div className="flex items-end gap-2 sm:col-span-2 sm:justify-end"><button type="submit" className="min-h-11 flex-1 rounded-lg bg-black px-4 text-sm font-semibold text-white sm:flex-none">Apply filters</button><button type="button" onClick={clear} disabled={!changed} className={secondaryButton}>Clear</button></div>
      {optionsError && <p role="status" className="text-sm text-amber-800 sm:col-span-2 xl:col-span-4">{optionsError}</p>}
    </form>

    {error ? <ErrorState title="Audit events could not be loaded" description={error} onRetry={() => setQuery((current) => ({ ...current, attempt: current.attempt + 1 }))} />
      : !items ? <div role="status" className="space-y-2"><span className="sr-only">Loading audit log…</span><LoadingSkeleton className="h-16 w-full" /><LoadingSkeleton className="h-16 w-full" /></div>
        : <>
          {items.length ? <ol aria-label="Audit events" className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">{items.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0"><p className="break-words font-medium">{item.label}</p><p className="mt-0.5 break-words text-sm text-neutral-600">{target(item)}</p><p className="mt-0.5 break-words text-xs text-neutral-500">{when(item.createdAt)} · {actor(item)}</p></div>
            <button type="button" onClick={() => setOpenId(item.id)} aria-label={`Details: ${item.label}, ${target(item)}`} className={secondaryButton}>Details</button>
          </li>)}</ol>
            : <EmptyState title="No audit events found" description={changed ? "No events match these filters." : "Actions will appear here as they happen."} />}
          <nav aria-label="Audit log pages" className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-neutral-500">Page {skip / PAGE + 1} · {items.length} events shown</p><div className="flex gap-2"><button type="button" disabled={!skip} onClick={() => setQuery((current) => ({ ...current, skip: Math.max(0, skip - PAGE) }))} className={secondaryButton}>Previous</button><button type="button" disabled={items.length < PAGE} onClick={() => setQuery((current) => ({ ...current, skip: skip + PAGE }))} className={secondaryButton}>Next</button></div></nav>
        </>}

    {openId && <Drawer title={detail?.label ?? "Audit event"} onClose={() => setOpenId(null)}>
      {detailError ? <p role="alert" className="text-sm text-red-800">{detailError}</p> : !detail ? <LoadingSkeleton className="h-32 w-full" /> : <div className="space-y-4 text-sm">
        <dl className="space-y-3">
          {([["When", when(detail.createdAt)], ["Performed by", `${actor(detail)}${detail.actorRole ? ` (${words(detail.actorRole)})` : ""}`], ["Record", target(detail)], ["Event identifier", detail.action], ["Record type", detail.entityType], ["Record ID", detail.entityId], ["Actor ID", detail.actorId], ["Audit ID", detail.id]] as const).map(([label, value]) => value ? <div key={label}><dt className="text-xs text-neutral-500">{label}</dt><dd className="mt-0.5 break-all">{value}</dd></div> : null)}
        </dl>
        {([["Before", detail.before], ["After", detail.after]] as const).map(([label, value]) => value === null ? null : <div key={label}><h3 className="font-semibold">{label}</h3><pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-neutral-100 p-3 text-xs">{JSON.stringify(value, null, 2)}</pre></div>)}
        {detail.entityId && <button type="button" onClick={() => { const next = { ...EMPTY, entityId: detail.entityId! }; setInput(next); setEntitySearch(""); apply(next); setOpenId(null); }} className={secondaryButton}>Show all events for this record</button>}
      </div>}
    </Drawer>}
  </div>;
}
