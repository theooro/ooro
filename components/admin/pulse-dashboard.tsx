"use client";

import { useEffect, useRef, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";

type Trip = {
  id: string; source?: string; startedAt: string; registrationNumber: string | null;
  summary: { distanceMeters: number | null; coverage: number; confidence: string; flags: string[]; final: boolean } | null;
};
type Report = {
  asOf: string; nextCursor: string | null; trips: Trip[];
  totals: { trips: number; summarised: number; distanceMeters: number | null; coverage: number | null };
};
const distance = (meters: number | null) => meters === null ? "Unknown" : `${(meters / 1000).toFixed(2)} km`;
const coverage = (share: number | null) => share === null ? "Unknown" : `${(share * 100).toFixed(1)}%`;
const button = "min-h-11 rounded border px-4 py-2 disabled:opacity-50 focus-visible:outline focus-visible:outline-2";

export function PulseDashboard() {
  const [report, setReport] = useState<Report | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [source, setSource] = useState("PHONE");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const filters = useRef({ from: "", to: "", source: "PHONE" });

  async function load(cursor?: string) {
    const current = ++request.current;
    const selected = cursor ? filters.current : { from, to, source };
    if (selected.from && selected.to && selected.from > selected.to) { setError("End date must be on or after start date."); return; }
    filters.current = selected;
    setBusy(true); setError("");
    if (!cursor) setReport(null);
    const query = new URLSearchParams({ limit: "25", source: selected.source, ...(selected.from ? { from: selected.from } : {}), ...(selected.to ? { to: selected.to } : {}), ...(cursor ? { cursor } : {}) });
    try {
      const response = await fetch(`/api/admin/pulse?${query}`, { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message ?? (response.status === 404 ? "Pulse is disabled." : "Pulse report could not be loaded."));
      if (!payload?.data) throw new Error("Pulse report could not be loaded.");
      if (current === request.current) setReport(previous => cursor && previous ? { ...payload.data, trips: [...previous.trips, ...payload.data.trips] } : payload.data);
    } catch (cause) {
      if (current === request.current) { setReport(null); setError(cause instanceof Error ? cause.message : "Pulse report could not be loaded."); }
    } finally { if (current === request.current) setBusy(false); }
  }
  useEffect(() => { void load(); return () => { request.current++; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="space-y-6">
    <PageHeader eyebrow="Admin / Operations" title="Pulse telemetry" description="Descriptive trip measurements from consenting drivers. Coverage gaps mean unknown time. These measurements do not determine pay, penalties or advertiser delivery." />
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void load(); }}>
      <label>From (India date)<input type="date" value={from} onChange={event => setFrom(event.target.value)} className="block min-h-11 rounded border px-3" /></label>
      <label>To (India date)<input type="date" value={to} onChange={event => setTo(event.target.value)} className="block min-h-11 rounded border px-3" /></label>
      <label>Observation source<select value={source} onChange={event => setSource(event.target.value)} className="block min-h-11 rounded border px-3"><option value="PHONE">Driver phone</option><option value="SCREEN">Native screen GNSS</option></select></label>
      <button className={button} disabled={busy}>Apply filters</button>
    </form>
    <p>Phone and native screen observations remain separate. No cross-source fusion or driving score is shown.</p>
    {busy && <p role="status">Loading Pulse report…</p>}
    {error && <p role="alert">{error} <button className={button} onClick={() => void load()}>Retry</button></p>}
    {report && <>
      <SectionCard title="Measured coverage" description={`As of ${new Date(report.asOf).toLocaleString()}`}>
        <dl className="grid gap-3 sm:grid-cols-4">
          <div><dt>Trips</dt><dd>{report.totals.trips}</dd></div>
          <div><dt>Summarised</dt><dd>{report.totals.summarised}</dd></div>
          <div><dt>Measured distance</dt><dd>{distance(report.totals.distanceMeters)}</dd></div>
          <div><dt>Time coverage</dt><dd>{coverage(report.totals.coverage)}</dd></div>
        </dl>
      </SectionCard>
      {report.trips.length === 0 ? <p>No trips match these filters.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Pulse trip quality and measurements</caption><thead><tr>{["Started", "Vehicle", "Distance", "Coverage", "Quality", "Flags"].map(label => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{report.trips.map(trip => <tr key={trip.id} className="border-t"><td className="p-3">{new Date(trip.startedAt).toLocaleString()}</td><td className="p-3">{trip.registrationNumber ?? "Unassigned"}</td><td className="p-3">{trip.summary ? distance(trip.summary.distanceMeters) : "Pending summary"}</td><td className="p-3">{trip.summary ? coverage(trip.summary.coverage) : "Unknown"}</td><td className="p-3">{trip.summary ? `${trip.summary.confidence} · ${trip.summary.final ? "Final" : "Provisional"}` : "Pending"}</td><td className="p-3">{trip.summary?.flags.join(", ") || "—"}</td></tr>)}</tbody></table></div>}
      {report.nextCursor && <button className={button} disabled={busy} onClick={() => void load(report.nextCursor!)}>Load more trips</button>}
    </>}
  </div>;
}
