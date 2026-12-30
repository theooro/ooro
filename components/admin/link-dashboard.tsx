"use client";

import { useEffect, useRef, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";

type Grant = { id: string; shiftId: string; driverId: string; displayId: string; expiresAt: string; revokedAt: string | null; messageCount: number; byteCount: number };
type Delivery = { id: string; eventId: string; status: string; code: string | null; receivedAt: string };
type Diagnostics = { asOf: string; enabled: boolean; totals: { activeGrants: number; pending: number; accepted: number; rejected: number }; grants: Grant[]; deliveries: Delivery[]; nextCursor: string | null };
const button = "min-h-11 rounded border px-4 py-2 disabled:opacity-50 focus-visible:outline focus-visible:outline-2";

export function LinkDashboard() {
  const [data, setData] = useState<Diagnostics | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  async function load(cursor?: string) {
    const version = ++request.current;
    setBusy(true); setError("");
    if (!cursor) setData(null);
    try {
      const query = new URLSearchParams({ limit: "25", ...(cursor ? { cursor } : {}) });
      const response = await fetch(`/api/admin/link?${query}`, { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(response.status === 404 ? "Link is disabled." : payload?.error?.message || "Link diagnostics are unavailable.");
      if (!payload?.data) throw new Error("Link diagnostics are unavailable.");
      if (request.current === version) setData(previous => cursor && previous ? { ...payload.data, deliveries: [...previous.deliveries, ...payload.data.deliveries] } : payload.data);
    } catch (cause) {
      if (request.current === version) { setData(null); setError(cause instanceof Error ? cause.message : "Link diagnostics are unavailable."); }
    } finally { if (request.current === version) setBusy(false); }
  }
  useEffect(() => { void load(); return () => { request.current++; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="space-y-6">
    <PageHeader eyebrow="Admin / Operations" title="OORO Link" description="Authorized relay delivery and backend acknowledgements. A local peer connection is not confirmation that an event reached the backend. Direct HTTPS remains the preferred path." />
    <button className={button} disabled={busy} onClick={() => void load()}>Refresh diagnostics</button>
    {busy && <p role="status">Loading Link diagnostics…</p>}
    {error && <p role="alert">{error} <button className={button} onClick={() => void load()}>Retry</button></p>}
    {data && <>
      <SectionCard title="Backend delivery" description={`As of ${new Date(data.asOf).toLocaleString()}`}><dl className="grid gap-4 sm:grid-cols-4">
        {[["Active grants", data.totals.activeGrants], ["Pending backend result", data.totals.pending], ["Accepted by backend", data.totals.accepted], ["Rejected by backend", data.totals.rejected]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl></SectionCard>
      <p>Peer radio and internet availability are unknown unless reported separately. Missing traffic is not evidence of driver fault.</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="p-3 text-left font-medium">Active assignment grants</caption><thead><tr>{["Grant", "Shift", "Driver", "Screen", "Expires", "Messages", "Bytes"].map(label => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{data.grants.map(grant => <tr key={grant.id} className="border-t"><td className="p-3">{grant.id}</td><td className="p-3">{grant.shiftId}</td><td className="p-3">{grant.driverId}</td><td className="p-3">{grant.displayId}</td><td className="p-3">{new Date(grant.expiresAt).toLocaleString()}</td><td className="p-3">{grant.messageCount}</td><td className="p-3">{grant.byteCount}</td></tr>)}</tbody></table></div>
      {data.grants.length === 0 && <p>No active grants.</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="p-3 text-left font-medium">Backend event results</caption><thead><tr>{["Event", "Result", "Reason", "Received"].map(label => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{data.deliveries.map(item => <tr key={item.id} className="border-t"><td className="p-3">{item.eventId}</td><td className="p-3">{item.status}</td><td className="p-3">{item.code ?? "—"}</td><td className="p-3">{new Date(item.receivedAt).toLocaleString()}</td></tr>)}</tbody></table></div>
      {data.deliveries.length === 0 && <p>No backend event results.</p>}
      {data.nextCursor && <button className={button} disabled={busy} onClick={() => void load(data.nextCursor!)}>Load more event results</button>}
    </>}
  </div>;
}
