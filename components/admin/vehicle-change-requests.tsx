"use client";

import { useCallback, useEffect, useState } from "react";

type Change = { id: string; reason: string; createdAt: string; requested: Record<string, string>; vehicle: { registrationNumber: string; type: string; cabType: string | null; driver: { user: { name: string | null } } } };
const LABELS: Record<string, string> = { registrationNumber: "Registration", type: "Vehicle type", cabType: "Cab type" };

/** Verified vehicles waiting for a registration or type change. Hidden when there is nothing to do. */
export function VehicleChangeRequests({ canDecide }: { canDecide: boolean }) {
  const [rows, setRows] = useState<Change[]>([]); const [total, setTotal] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({}); const [error, setError] = useState(""); const [checked, setChecked] = useState<Record<string, boolean>>({}); const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const response = await fetch("/api/admin/vehicle-changes", { cache: "no-store" });
    const body = await response.json().catch(() => null);
    if (!response.ok) { setError(body?.error?.message || "Change requests could not be loaded."); return; }
    setRows(body.data.rows); setTotal(body.data.total);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function decide(id: string, decision: "APPROVE" | "REJECT") {
    const note = notes[id]?.trim() ?? "";
    if (note.length < 5) { setError("Write what you checked, or why you are rejecting."); return; }
    setBusy(id); setError("");
    const response = await fetch(`/api/admin/vehicle-changes/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision, note, rcChecked: decision === "APPROVE" ? checked[id] === true : undefined }) });
    if (!response.ok) setError((await response.json().catch(() => null))?.error?.message || "The decision could not be saved.");
    setBusy(""); await load();
  }

  if (!total && !error) return null;
  return <section className="rounded border p-4 text-sm" aria-labelledby="vehicle-changes">
    <h2 id="vehicle-changes" className="font-medium">Vehicle changes waiting ({total})</h2>
    {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
    <ul>{rows.map(item => <li key={item.id} className="mt-3 border-t pt-3">
      <p>{item.vehicle.driver.user.name || "Driver"} · {item.vehicle.registrationNumber}</p>
      <p>{Object.entries(item.requested).map(([field, value]) => `${LABELS[field] ?? field}: ${item.vehicle[field as "type"] ?? "none"} → ${value}`).join(", ")}</p>
      <p className="text-neutral-500">Driver says: {item.reason}</p>
      {canDecide && <p className="mt-2 flex flex-wrap items-center gap-2">
        <input className="rounded border px-2 py-1" aria-label={`Review note for ${item.vehicle.registrationNumber}`} placeholder="What you checked (RC, photo)" value={notes[item.id] ?? ""} onChange={event => setNotes(current => ({ ...current, [item.id]: event.target.value }))} />
        <label><input type="checkbox" checked={checked[item.id] === true} onChange={event => setChecked(current => ({ ...current, [item.id]: event.target.checked }))} /> I checked the new RC</label>
        <button type="button" disabled={busy === item.id || !checked[item.id]} className="underline" onClick={() => void decide(item.id, "APPROVE")}>Approve</button>
        <button type="button" disabled={busy === item.id} className="underline" onClick={() => void decide(item.id, "REJECT")}>Reject</button>
      </p>}
    </li>)}</ul>
  </section>;
}
