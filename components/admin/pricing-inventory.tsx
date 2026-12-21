"use client";
import { useEffect, useState } from "react";
type Plan = { id: string; name: string; customerType: string; commitmentMonths?: number | null; autoDayRate?: number | null; impressionRate?: number | null; isPublic: boolean };
export function PricingTable() {
  const [plans, setPlans] = useState<Plan[]>([]); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [editingId, setEditingId] = useState<string | null>(null); const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ name: "", autoDayRate: "", impressionRate: "", isPublic: false });
  async function load() {
    const response = await fetch("/api/admin/pricing", { cache: "no-store" }); const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || "Unable to load pricing");
    setPlans(payload.data?.plans || []);
  }
  useEffect(() => { void load().catch(cause => setError(cause instanceof Error ? cause.message : "Unable to load pricing")); }, []);
  function edit(plan: Plan) { setError(""); setNotice(""); setEditingId(plan.id); setDraft({ name: plan.name, autoDayRate: plan.autoDayRate == null ? "" : String(plan.autoDayRate), impressionRate: plan.impressionRate == null ? "" : String(plan.impressionRate), isPublic: plan.isPublic }); }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editingId) return; setSaving(true); setError(""); setNotice("");
    const payload = { name: draft.name, autoDayRate: draft.autoDayRate === "" ? null : Number(draft.autoDayRate), impressionRate: draft.impressionRate === "" ? null : Number(draft.impressionRate), isPublic: draft.isPublic };
    try {
      const response = await fetch(`/api/admin/pricing/${encodeURIComponent(editingId)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error?.message || "Pricing could not be saved.");
      setPlans(current => current.map(plan => plan.id === editingId ? { ...plan, ...payload } : plan)); setEditingId(null); setNotice("Pricing plan saved and audited.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Pricing could not be saved."); }
    finally { setSaving(false); }
  }
  return <section aria-label="Pricing plans" className="overflow-x-auto border border-neutral-200 bg-white">
    <p aria-live="polite" role={error ? "alert" : "status"} className="px-5 pt-4 text-sm text-neutral-700">{error || notice}</p>
    <div className="min-w-[620px] divide-y">
      {plans.map(plan => <div key={plan.id}>
        <div className="grid grid-cols-[1.4fr_1fr_1fr_1fr_auto] items-center gap-4 p-5 text-sm"><span className="font-medium">{plan.name}</span><span>{plan.customerType}</span><span>{plan.impressionRate != null ? `₹${plan.impressionRate} / impression` : plan.autoDayRate != null ? `₹${plan.autoDayRate} / auto-day` : "Rate set by quote"}</span><span className="text-neutral-500">{plan.isPublic ? "Public" : "Verified only"}</span><button type="button" onClick={() => edit(plan)} className="min-h-11 border border-neutral-300 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Edit</button></div>
        {editingId === plan.id && <form onSubmit={save} className="grid gap-4 border-t border-neutral-200 bg-neutral-50 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-sm">Plan name<input required minLength={2} maxLength={120} value={draft.name} onChange={event => setDraft(value => ({ ...value, name: event.target.value }))} className="min-h-11 border border-neutral-300 bg-white px-3"/></label>
          <label className="grid gap-1 text-sm">Auto-day rate (₹)<input type="number" min="0" step="1" value={draft.autoDayRate} onChange={event => setDraft(value => ({ ...value, autoDayRate: event.target.value }))} className="min-h-11 border border-neutral-300 bg-white px-3"/></label>
          <label className="grid gap-1 text-sm">Impression rate (₹)<input type="number" min="0" step="1" value={draft.impressionRate} onChange={event => setDraft(value => ({ ...value, impressionRate: event.target.value }))} className="min-h-11 border border-neutral-300 bg-white px-3"/></label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={draft.isPublic} onChange={event => setDraft(value => ({ ...value, isPublic: event.target.checked }))}/> Available publicly</label>
          <div className="flex flex-wrap gap-3 sm:col-span-2 lg:col-span-4"><button disabled={saving} className="min-h-11 bg-black px-4 text-sm font-semibold text-white disabled:opacity-60">{saving ? "Saving…" : "Save pricing"}</button><button type="button" onClick={() => setEditingId(null)} className="min-h-11 border border-neutral-300 px-4 text-sm font-semibold">Cancel</button></div>
        </form>}
      </div>)}
      {!plans.length && !error && <p className="p-8 text-sm text-neutral-500">No active pricing plans.</p>}
    </div>
  </section>;
}
export function PricingOverrideForm() { const [form, setForm] = useState({ organizationId: "", pricingPlanId: "", customRate: "" }); const [message, setMessage] = useState(""); async function save(event: React.FormEvent) { event.preventDefault(); const response = await fetch("/api/admin/pricing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...form, customRate: Number(form.customRate) }) }); const payload = await response.json(); setMessage(response.ok ? "Override saved." : payload.error?.message || "Override could not be saved."); } return <form onSubmit={save} className="border border-neutral-200 bg-white p-5"><p className="font-medium">Add organisation override</p><p className="mt-1 text-xs leading-5 text-neutral-500">Use IDs from the operations record. Overrides are effective-dated and returned only to the matching verified organisation.</p><div className="mt-4 grid gap-3 sm:grid-cols-3"><input required placeholder="Organisation ID" value={form.organizationId} onChange={e => setForm({ ...form, organizationId: e.target.value })} className="rounded border px-3 py-2 text-sm"/><input required placeholder="Pricing plan ID" value={form.pricingPlanId} onChange={e => setForm({ ...form, pricingPlanId: e.target.value })} className="rounded border px-3 py-2 text-sm"/><input required type="number" min="0" placeholder="Custom rate" value={form.customRate} onChange={e => setForm({ ...form, customRate: e.target.value })} className="rounded border px-3 py-2 text-sm"/></div><button className="mt-4 rounded bg-black px-4 py-2 text-sm text-white">Save override</button>{message && <p className="mt-3 text-sm text-neutral-600">{message}</p>}</form>; }
export function InventorySummary() { const [data, setData] = useState<{ activeScreens: number; totalSlots: number; commercialCapacity: number; paidSlots: number; reservedSlots: number; premiumSlots: number; availableCommercialSlots: number; fillRate: number; revenuePerActiveScreenDay: number; revenuePerPaidSlotDay: number } | null>(null); const [error, setError] = useState(""); useEffect(() => { fetch("/api/admin/inventory", { cache: "no-store" }).then(async r => { const p = await r.json(); if (!r.ok) throw new Error(p.error?.message || "Unable to load inventory"); setData(p.data); }).catch(e => setError(e.message)); }, []); if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>; if (!data) return <p className="text-sm text-neutral-500">Loading inventory…</p>; return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[[data.activeScreens, "active screens"], [data.totalSlots, "total slots / day"], [data.paidSlots, "paid slot-days / 30 days"], [`${(data.fillRate * 100).toFixed(1)}%`, "commercial slot fill rate"], [data.availableCommercialSlots, "available commercial slots"], [data.reservedSlots, "reserved slots"], [data.premiumSlots, "Premium+ slots"], [`₹${Math.round(data.revenuePerActiveScreenDay).toLocaleString("en-IN")}`, "revenue / active screen day"]].map(([value, label]) => <div className="border border-neutral-200 bg-white p-5" key={String(label)}><p className="text-2xl font-medium">{value}</p><p className="mt-2 text-sm text-neutral-500">{label}</p></div>)}</div>; }
