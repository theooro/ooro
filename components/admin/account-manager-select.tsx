"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function AccountManagerSelect({ organizationId, current, staff }: { organizationId: string; current: string | null; staff: Array<{ id: string; label: string }> }) {
  const router = useRouter(); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  async function save(value: string) {
    setSaving(true); setError("");
    const response = await fetch(`/api/admin/clients/${organizationId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountManagerId: value || null }) }).catch(() => null);
    if (!response?.ok) setError((await response?.json().catch(() => null))?.error?.message || "Could not save.");
    setSaving(false); router.refresh();
  }
  return <span><select aria-label="Account manager" disabled={saving} value={current ?? ""} onChange={event => void save(event.target.value)} className="border border-neutral-300 bg-white px-2 py-1 text-sm"><option value="">Not assigned</option>{staff.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}</select>{error && <span role="alert" className="ml-2 text-red-700">{error}</span>}</span>;
}
