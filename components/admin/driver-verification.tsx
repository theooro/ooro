"use client";

import { useState } from "react";

export type ReviewDocument = { id: string; documentType: string; status: string; scanStatus: string; rejectionReason?: string | null; submittedAt: string; expiresAt?: string | null };
export type ReviewVehicle = { id: string; registrationNumber: string; type: string; status: string };

const day = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** The documents and vehicles staff must check before a driver can be approved. */
export function DriverVerification({ driverId, documents, vehicles, canReview, canApproveVehicles, onChange }: { driverId: string; documents: ReviewDocument[]; vehicles: ReviewVehicle[]; canReview: boolean; canApproveVehicles: boolean; onChange: () => Promise<void> }) {
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const base = `/api/admin/drivers/${driverId}`;
  const latestFirst = [...documents].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  const certificate = latestFirst.find(document => document.documentType === "RC" && document.status === "VERIFIED");

  async function send(path: string, body?: unknown) {
    setBusy(true); setError("");
    try {
      const response = await fetch(base + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (response.ok) return payload.data;
      // Someone else may have decided it, so show the current state with the reason.
      if (response.status === 409) await onChange();
      setError(payload?.error?.message || "That could not be completed.");
    } catch {
      setError("Could not reach the server. Try again.");
    } finally { setBusy(false); }
    return null;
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
  async function decideVehicle(vehicle: ReviewVehicle, decision: "VERIFIED" | "REJECTED") {
    const note = window.prompt(decision === "VERIFIED" ? `Confirm the certificate matches ${vehicle.registrationNumber}. What did you check?` : "Why is this vehicle rejected?")?.trim();
    if (!note) return;
    if (await send(`/vehicles/${vehicle.id}/decision`, { decision, note, registrationNumber: vehicle.registrationNumber, rcDocumentId: certificate?.id })) await onChange();
  }

  return <div className="mt-5 space-y-4">
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!documents.length && <p className="text-sm text-neutral-500">No documents submitted yet.</p>}
    <ul className="grid gap-3 sm:grid-cols-2">{latestFirst.map(document => {
      const expired = Boolean(document.expiresAt && new Date(document.expiresAt) <= new Date());
      const mayDecide = canReview && (document.documentType !== "RC" || canApproveVehicles) && (document.status === "PENDING" || canApproveVehicles);
      return <li className="rounded-lg border border-neutral-200 p-3" key={document.id} aria-label={`${document.documentType} ${document.status}`}>
        <p className="text-sm font-medium">{document.documentType}</p>
        <p className="mt-1 text-xs text-neutral-500">{document.status}{document.rejectionReason ? ` · ${document.rejectionReason}` : ""}</p>
        <p className={`mt-1 text-xs ${expired ? "text-red-700" : "text-neutral-500"}`}>Submitted {day(document.submittedAt)}{document.expiresAt ? ` · ${expired ? "Expired" : "Expires"} ${day(document.expiresAt)}` : ""}{document.scanStatus !== "CLEAN" ? " · Not malware-scanned" : ""}</p>
        {canReview && <p className="mt-2 flex gap-3 text-xs">
          {document.scanStatus === "CLEAN" && <button type="button" disabled={busy} className="underline" onClick={() => void view(document.id)}>View</button>}
          {mayDecide && document.status !== "VERIFIED" && document.scanStatus === "CLEAN" && !expired && <button type="button" disabled={busy} className="underline" onClick={() => void decideDocument(document.id, "VERIFIED")}>Verify</button>}
          {mayDecide && document.status !== "REJECTED" && <button type="button" disabled={busy} className="underline" onClick={() => void decideDocument(document.id, "REJECTED")}>Reject</button>}
        </p>}
      </li>;
    })}</ul>
    {vehicles.map(vehicle => <div className="rounded-lg border border-neutral-200 p-3 text-sm" key={vehicle.id} aria-label={`Vehicle ${vehicle.registrationNumber}`} role="group">
      <p className="font-medium">{vehicle.registrationNumber} · {vehicle.type}</p>
      <p className="mt-1 text-xs text-neutral-500">{vehicle.status}</p>
      {canApproveVehicles && ["PENDING", "REJECTED"].includes(vehicle.status) && <p className="mt-2 flex gap-3 text-xs">
        <button type="button" disabled={busy} className="underline" onClick={() => void decideVehicle(vehicle, "VERIFIED")}>Verify vehicle</button>
        <button type="button" disabled={busy} className="underline" onClick={() => void decideVehicle(vehicle, "REJECTED")}>Reject vehicle</button>
      </p>}
    </div>)}
  </div>;
}
