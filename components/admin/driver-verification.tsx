"use client";

import { useState } from "react";

export type ReviewDocument = { id: string; documentType: string; status: string; rejectionReason?: string | null };
export type ReviewVehicle = { id: string; registrationNumber: string; type: string; status: string };

/** The documents and vehicles staff must check before a driver can be approved. */
export function DriverVerification({ driverId, documents, vehicles, canReview, canApproveVehicles, onChange }: { driverId: string; documents: ReviewDocument[]; vehicles: ReviewVehicle[]; canReview: boolean; canApproveVehicles: boolean; onChange: () => Promise<void> }) {
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const base = `/api/admin/drivers/${driverId}`;

  async function send(path: string, body?: unknown) {
    setBusy(true); setError("");
    try {
      const response = await fetch(base + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) { setError(payload?.error?.message || "That could not be completed."); return null; }
      return payload.data;
    } finally { setBusy(false); }
  }
  async function view(documentId: string) {
    // Opened before the request so the browser does not block it as a popup.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    const data = await send(`/documents/${documentId}/access`);
    if (data?.url && tab) tab.location.href = data.url; else tab?.close();
  }
  async function decideDocument(documentId: string, status: "VERIFIED" | "REJECTED") {
    const rejectionReason = status === "REJECTED" ? window.prompt("What should the driver fix?")?.trim() : undefined;
    if (status === "REJECTED" && !rejectionReason) return;
    if (await send(`/documents/${documentId}/decision`, { status, rejectionReason })) await onChange();
  }
  async function decideVehicle(vehicleId: string, decision: "VERIFIED" | "REJECTED") {
    const note = window.prompt(decision === "VERIFIED" ? "What did you check? (RC, photos)" : "Why is this vehicle rejected?")?.trim();
    if (!note) return;
    if (await send(`/vehicles/${vehicleId}/decision`, { decision, note })) await onChange();
  }

  return <div className="mt-5 space-y-4">
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2">{documents.map(document => <div className="rounded-lg border border-neutral-200 p-3" key={document.id}>
      <p className="text-sm font-medium">{document.documentType}</p>
      <p className="mt-1 text-xs text-neutral-500">{document.status}{document.rejectionReason ? ` · ${document.rejectionReason}` : ""}</p>
      {canReview && <p className="mt-2 flex gap-3 text-xs">
        <button type="button" disabled={busy} className="underline" onClick={() => void view(document.id)}>View</button>
        {(document.documentType !== "RC" || canApproveVehicles) && <>
          <button type="button" disabled={busy} className="underline" onClick={() => void decideDocument(document.id, "VERIFIED")}>Verify</button>
          <button type="button" disabled={busy} className="underline" onClick={() => void decideDocument(document.id, "REJECTED")}>Reject</button>
        </>}
      </p>}
    </div>)}</div>
    {vehicles.map(vehicle => <div className="rounded-lg border border-neutral-200 p-3 text-sm" key={vehicle.id}>
      <p className="font-medium">{vehicle.registrationNumber} · {vehicle.type}</p>
      <p className="mt-1 text-xs text-neutral-500">{vehicle.status}</p>
      {canApproveVehicles && ["PENDING", "REJECTED"].includes(vehicle.status) && <p className="mt-2 flex gap-3 text-xs">
        <button type="button" disabled={busy} className="underline" onClick={() => void decideVehicle(vehicle.id, "VERIFIED")}>Verify vehicle</button>
        <button type="button" disabled={busy} className="underline" onClick={() => void decideVehicle(vehicle.id, "REJECTED")}>Reject vehicle</button>
      </p>}
    </div>)}
  </div>;
}
