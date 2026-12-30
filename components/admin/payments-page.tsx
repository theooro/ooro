"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/app/app-ui";

type Due = { id: string; name: string; advertiser?: string | null; ownerEmail?: string | null; status: string; awaitingConfirmation?: boolean };

export function PaymentsPage() {
  const [items, setItems] = useState<Due[]>([]); const [total, setTotal] = useState(0); const [canRecord, setCanRecord] = useState(false);
  const [search, setSearch] = useState(""); const [open, setOpen] = useState<string | null>(null); const [reference, setReference] = useState(""); const [amount, setAmount] = useState(""); const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const latest = useRef(0);

  const load = useCallback(async (skip: number) => {
    const request = ++latest.current;
    const response = await fetch(`/api/admin/payments?${new URLSearchParams({ search, skip: String(skip) })}`, { cache: "no-store" });
    const body = await response.json().catch(() => null);
    if (request !== latest.current) return;
    if (!response.ok) { setError(body?.error?.message || "Payments are unavailable"); return; }
    setError(""); setTotal(body.total); setCanRecord(body.canRecord);
    setItems(current => skip ? [...current, ...body.data] : body.data);
  }, [search]);
  useEffect(() => { const timer = setTimeout(() => void load(0), 250); return () => clearTimeout(timer); }, [load]);

  function choose(id: string | null) { setOpen(id); setReference(""); setAmount(""); setConfirming(false); setError(""); setNotice(""); }

  async function record(item: Due) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/campaigns/${item.id}/payment`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reference, amountRupees: amount.trim() }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error?.message || "Payment could not be recorded");
      choose(null); setNotice(`Payment recorded for ${item.name}. A second person must confirm it in Finance.`); await load(0);
    } catch (caught) { setConfirming(false); setError(caught instanceof Error ? caught.message : "Payment could not be recorded"); }
    finally { setBusy(false); }
  }

  return <div className="space-y-6"><PageHeader title="Payments" description="Client campaigns with no confirmed payment. Record money only after it has arrived; a second person confirms it in Finance."/>
    <label className="block max-w-md text-sm">Search campaign or client<input type="search" value={search} onChange={event => setSearch(event.target.value)} className="mt-1 block w-full border border-neutral-300 bg-white px-3 py-2 text-neutral-900"/></label>
    {error && <p role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <p className="text-sm text-neutral-500">{total} awaiting payment</p>
    <ul aria-label="Campaigns awaiting payment" className="divide-y divide-neutral-200 border border-neutral-200 bg-white text-neutral-900">{items.map(item => <li key={item.id} className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium">{item.name}</p><p className="text-sm text-neutral-500">{[item.advertiser, item.ownerEmail, item.status.replaceAll("_", " ")].filter(Boolean).join(" · ")}</p>{item.awaitingConfirmation && <p className="text-sm text-amber-800">Recorded. Waiting for a second person to confirm it.</p>}</div>{canRecord && <button type="button" onClick={() => choose(open === item.id ? null : item.id)} className="border border-neutral-300 px-3 py-2 text-sm">{open === item.id ? "Cancel" : "Record payment"}</button>}</div>
      {open === item.id && <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); if (confirming) void record(item); else setConfirming(true); }}>
        <label className="text-sm">Bank or UPI reference<input required maxLength={120} value={reference} onChange={event => { setReference(event.target.value); setConfirming(false); }} className="mt-1 block border border-neutral-300 px-3 py-2"/></label>
        <label className="text-sm">Amount received (₹)<input required inputMode="decimal" pattern="\d{1,9}(\.\d{1,2})?" value={amount} onChange={event => { setAmount(event.target.value); setConfirming(false); }} className="mt-1 block border border-neutral-300 px-3 py-2"/></label>
        <button type="submit" disabled={busy} className="bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-50">{confirming ? `Confirm ₹${amount} received` : "Continue"}</button>
        {confirming && <p className="w-full text-sm text-amber-800">The campaign is marked paid only after a second person confirms it.</p>}
      </form>}
    </li>)}</ul>
    {items.length < total && <button type="button" onClick={() => void load(items.length)} className="text-sm underline">Show more ({items.length} of {total})</button>}
  </div>;
}
