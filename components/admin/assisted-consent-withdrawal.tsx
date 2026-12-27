"use client";

import { useState } from "react";

const PURPOSES = [["LOCATION", "Location while on duty"], ["DATA_PROCESSING", "Processing driver data"]] as const;

/** Records a withdrawal the driver has asked for. Staff cannot give consent on a driver's behalf. */
export function AssistedConsentWithdrawal({ driverId }: { driverId: string }) {
  const [purpose, setPurpose] = useState<string>(PURPOSES[0][0]);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!window.confirm("Withdraw this consent? Tracking stops, duty and screen shift end, and the driver cannot start duty until they consent again.")) return;
    setBusy(true); setMessage("");
    const response = await fetch(`/api/admin/drivers/${driverId}/consent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose, reason }) }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setMessage(response?.ok ? (body?.data?.withdrawn ? "Withdrawal recorded." : "There was no consent to withdraw. Duty and shifts were ended.") : body?.error?.message || "The withdrawal could not be recorded.");
    if (response?.ok) setReason("");
    setBusy(false);
  }
  return <details className="rounded border border-neutral-200 p-3 text-sm">
    <summary className="cursor-pointer font-medium">Withdraw consent at the driver&apos;s request</summary>
    <p className="mt-2 text-neutral-600">Use only when the driver has asked. Tracking stops at once and duty stays blocked until they consent again.</p>
    <div className="mt-2 flex flex-wrap gap-2">
      <select aria-label="Consent purpose" value={purpose} onChange={event => setPurpose(event.target.value)} className="min-h-11 rounded border px-2">{PURPOSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <input aria-label="How the driver asked" placeholder="How the driver asked (ticket, call)" value={reason} onChange={event => setReason(event.target.value)} className="min-h-11 flex-1 rounded border px-2"/>
      <button type="button" disabled={busy || reason.trim().length < 10} onClick={() => void send()} className="min-h-11 rounded border px-3 disabled:opacity-40">Record withdrawal</button>
    </div>
    <p role="status" className="mt-2">{message}</p>
  </details>;
}
