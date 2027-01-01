"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { PageHeader } from "@/components/app/app-ui";

/* eslint-disable @typescript-eslint/no-explicit-any -- rows are the API's JSON */
type Row = any;
type Field = { name: string; label: string; type?: "text" | "number" | "date" | "select" | "checkbox"; options?: Array<[string, string]>; required?: boolean; initial?: string };
type Ask = { title: string; warning?: string; fields: Field[]; confirm: string; run: (values: Record<string, string>) => Promise<string> };

const TABS = ["Overview", "Earnings", "Payouts", "Payout methods", "Compensation", "Advertisers", "Reconciliation", "Reconciliation flags", "History"] as const;
type Tab = (typeof TABS)[number];

const rupees = (paise: unknown) => { const value = Number(paise ?? 0); return `${value < 0 ? "−" : ""}₹${(Math.abs(value) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`; };
const when = (value?: string | null) => value ? new Date(value).toLocaleString("en-IN") : "—";
const words = (value: string) => value.replaceAll("_", " ").toLowerCase();
const paise = (value: string) => Math.round(Number(value || 0) * 100);
const button = "min-h-9 border border-neutral-300 bg-white px-3 text-sm text-neutral-900 disabled:opacity-50";

async function call(path: string, body?: object) {
  const response = await fetch(`/api/admin/finance/${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.code === "MFA_REAUTH_REQUIRED" ? "Verification was cancelled. Nothing was changed." : payload?.error?.message || "The request could not be completed");
  return payload.data;
}

function Table({ label, head, rows, empty }: { label: string; head: string[]; rows: Array<{ key: string; cells: ReactNode[] }>; empty: string }) {
  if (!rows.length) return <p className="border border-dashed border-neutral-300 p-6 text-sm text-neutral-500">{empty}</p>;
  return <div className="overflow-x-auto border border-neutral-200 bg-white text-neutral-900">
    <table aria-label={label} className="w-full text-left text-sm">
      <thead><tr className="border-b border-neutral-200">{head.map(name => <th key={name} scope="col" className="p-3 font-medium">{name}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key} className="border-b border-neutral-100 align-top">{row.cells.map((cell, index) => <td key={index} className="p-3">{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

export function FinancePage() {
  const [tab, setTab] = useState<Tab>("Overview");
  const [data, setData] = useState<Row>(null); const [plans, setPlans] = useState<Row[]>([]); const [waiting, setWaiting] = useState<Row[]>([]); const [unconfirmed, setUnconfirmed] = useState<Row[]>([]);
  const [status, setStatus] = useState(""); const [search, setSearch] = useState(""); const [skip, setSkip] = useState(0);
  const [ask, setAsk] = useState<Ask | null>(null); const [visit, setVisit] = useState(0); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const latest = useRef(0);
  const scanCursors = useRef<Record<string, string>>({});

  const load = useCallback(async () => {
    const request = ++latest.current;
    const query = new URLSearchParams({ skip: String(skip), ...(status ? { status } : {}), ...(search ? { search } : {}) });
    const path = { Overview: "summary", Earnings: `earnings?${query}`, Payouts: `payouts?${query}`, "Payout methods": "payout-methods", Compensation: `drivers?${query}`, Advertisers: `campaigns?${query}`, Reconciliation: `drivers?${query}`, "Reconciliation flags": `reconciliation-flags?${query}`, History: `history?${query}` }[tab];
    try {
      const pending = { Compensation: "compensation/assignments", Advertisers: "refunds" }[tab as "Compensation" | "Advertisers"];
      const incoming = tab === "Advertisers" ? call("payments") : null;
      const [next, nextPlans, nextWaiting, nextIncoming] = await Promise.all([call(path), tab === "Compensation" ? call("compensation/plans") : null, pending ? call(pending) : null, incoming]);
      if (request !== latest.current) return;
      setData({ tab, ...next }); if (nextPlans) setPlans(nextPlans.items); setWaiting(nextWaiting?.items ?? []); setUnconfirmed(nextIncoming?.items ?? []); setError("");
    } catch (caught) { if (request === latest.current) setError(caught instanceof Error ? caught.message : "Finance is unavailable"); }
  }, [tab, status, search, skip]);
  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer); }, [load, visit]);

  // Choosing the section already shown reads it again.
  const open = (next: Tab) => { setVisit(count => count + 1); setTab(next); setStatus(""); setSearch(""); setSkip(0); setData(null); setAsk(null); setError(""); setNotice(""); };
  const request = (next: Ask) => { setNotice(""); setError(""); setAsk(next); };
  /** An action with nothing to fill in still asks to be confirmed. */
  const confirm = (title: string, run: () => Promise<string>, warning?: string) => request({ title, warning, fields: [], confirm: title, run });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ask) return;
    const values = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>;
    setBusy(true); setError("");
    try { setNotice(await ask.run(values)); setAsk(null); setVisit(count => count + 1); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "The request could not be completed"); }
    finally { setBusy(false); }
  }

  const reason: Field = { name: "reason", label: "Reason", required: true };
  const earningActions = (row: Row) => <div className="flex flex-wrap gap-2">
    {row.status === "PENDING" && <button type="button" className={button} onClick={() => confirm(`Verify ${rupees(row.amountMinor)} for ${row.driverName}`, async () => { await call(`earnings/${row.id}/verify`, {}); return "Earning verified."; })}>Verify</button>}
    {row.status === "VERIFIED" && <button type="button" className={button} onClick={() => confirm(`Release ${rupees(row.amountMinor)} to ${row.driverName}`, async () => { await call(`earnings/${row.id}/release`, {}); return "Added to the driver's available balance."; })}>Release</button>}
    {["PENDING", "VERIFIED", "HELD"].includes(row.status) && <button type="button" className={button} onClick={() => request({ title: `Reverse ${rupees(row.amountMinor)} for ${row.driverName}`, fields: [reason], confirm: "Reverse earning", run: async values => { await call(`earnings/${row.id}/reverse`, values); return "Earning reversed."; } })}>Reverse</button>}
  </div>;

  const move = (row: Row, to: string, label: string, fields: Field[] = []) => <button type="button" className={button} onClick={() => request({ title: `${label}: ${rupees(row.amountMinor)} to ${row.driverName}`, warning: to === "COMPLETED" ? "Record this only after the money has left the bank. OORO does not send it." : undefined, fields, confirm: label, run: async values => { await call(`payouts/${row.id}/transition`, { to, ...values }); return `Payout ${words(to)}.`; } })}>{label}</button>;
  const payoutActions = (row: Row) => <div className="flex flex-wrap gap-2">
    {row.status === "REQUESTED" && move(row, "UNDER_REVIEW", "Start review")}
    {row.status === "UNDER_REVIEW" && move(row, "PROCESSING", "Approve")}
    {["REQUESTED", "UNDER_REVIEW"].includes(row.status) && move(row, "REJECTED", "Reject", [reason])}
    {row.status === "PROCESSING" && <>{move(row, "COMPLETED", "Record payment", [{ name: "reference", label: "Bank or UPI reference", required: true }])}{move(row, "FAILED", "Mark failed", [reason])}</>}
    {row.status === "COMPLETED" && move(row, "REVERSED", "Reverse", [reason])}
  </div>;

  const showDetails = async (row: Row) => {
    setError("");
    try { const details = await call(`payout-methods/${row.id}/value`); setNotice(`${row.driverName} · ${details.type}: ${details.value}. This view was recorded.`); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Details are unavailable"); }
  };

  const newPlan = () => request({
    title: "Draft a compensation plan", confirm: "Save draft", warning: "A draft pays nothing until the owner approves it and it is assigned to a driver. Enter only rates that have been agreed.",
    fields: [
      { name: "name", label: "Plan name", required: true },
      { name: "base", label: "Base pay (₹)", type: "number", required: true },
      { name: "baseBasis", label: "Base paid per", type: "select", options: [["DUTY_SESSION", "Verified duty session"], ["RIDE", "Completed ride"]] },
      { name: "minDutyMinutes", label: "Shortest duty that earns base (minutes)", type: "number", required: true },
      { name: "maxBasePerDay", label: "Base payments per day, at most", type: "number", required: true },
      { name: "ride", label: "Extra per completed ride (₹)", type: "number", required: true },
      { name: "ad", label: "Advertising incentive per verified minute (₹)", type: "number", required: true },
      { name: "cached", label: "OORO pays for cached plays after an advertiser's cutoff", type: "checkbox" },
    ],
    run: async values => {
      await call("compensation/plans", { name: values.name, rules: { basePaise: paise(values.base), baseBasis: values.baseBasis, minDutyMinutes: Number(values.minDutyMinutes), maxBasePerDay: Number(values.maxBasePerDay), ridePaise: paise(values.ride), adPerMinutePaise: paise(values.ad), compensateCachedPlays: values.cached === "on" } });
      return "Draft saved. The owner must approve it.";
    },
  });

  const driverActions = (row: Row) => <div className="flex flex-wrap gap-2">
    <button type="button" className={button} onClick={() => request({ title: `Propose a plan for ${row.name || row.phone}`, confirm: "Send to the owner", warning: "It pays nothing until the owner approves it.", fields: [{ name: "planId", label: "Approved plan", type: "select", options: plans.filter(plan => plan.approvedAt).map(plan => [plan.id, plan.name]), required: true }, { name: "from", label: "In force from", type: "date", required: true }], run: async values => { await call("compensation/assignments", { planId: values.planId, driverId: row.id, effectiveFrom: new Date(`${values.from}T00:00:00+05:30`).toISOString() }); return "Sent to the owner for approval."; } })}>Propose plan</button>
    <button type="button" className={button} onClick={() => confirm(`Calculate pay for ${row.name || row.phone}'s completed work`, async () => { const done = await call("accrue", { driverId: row.id }); return `Checked ${done.rides} rides and ${done.dutySessions} duty sessions from the last 90 days.`; })}>Calculate pay</button>
    <button type="button" className={button} onClick={() => request({ title: `Bonus or adjustment for ${row.name || row.phone}`, confirm: "Enter for verification", fields: [{ name: "type", label: "Kind", type: "select", options: [["BONUS", "Performance bonus"], ["ADJUSTMENT", "Adjustment"]] }, { name: "amountRupees", label: "Amount (₹, negative only for an adjustment)", required: true }, reason, { name: "reference", label: "Your reference (used once)", required: true }], run: async values => { await call("earnings", { driverId: row.id, ...values }); return "Entered. It needs verification like any earning."; } })}>Bonus or adjustment</button>
  </div>;

  const money = (row: Row, action: "PAYMENT" | "REFUND" | "AGREE", label: string) => <button type="button" className={button} onClick={() => request({ title: `${label}: ${row.name}`, warning: action === "AGREE" ? undefined : action === "REFUND" ? "Another person must approve it before it enters the ledger." : "Record only money that has already moved. Another person must confirm it before it counts.", confirm: label, fields: [{ name: "reference", label: action === "AGREE" ? "Order or agreement reference" : "Bank or UPI reference", required: true }, { name: "amountRupees", label: "Amount (₹)", required: true }, { name: "note", label: "Note" }], run: async values => { await call(`campaigns/${row.id}/payment`, { action, reference: values.reference, amountRupees: values.amountRupees, ...(values.note ? { note: values.note } : {}) }); return action === "REFUND" ? `Refund for ${row.name} is waiting for a second person.` : action === "PAYMENT" ? `Payment for ${row.name} is waiting for a second person to confirm it.` : `${label} recorded for ${row.name}.`; } })}>{label}</button>;

  const reconcile = async (row: Row) => {
    setError("");
    try {
      const result = await call(`drivers/${row.id}/reconciliation`);
      setNotice(`${row.name || row.phone}: pending ${rupees(result.pending)}, verified ${rupees(result.verified)}, released ${rupees(result.released)}, reserved ${rupees(result.reserved)}, paid ${rupees(result.paid)}, available ${rupees(result.available)}. ${result.balanced ? "Balanced." : "DOES NOT BALANCE."}`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Reconciliation failed"); }
  };

  const inventoryCancelled = async (row: Row) => {
    setError("");
    try {
      const cursor = scanCursors.current[row.id];
      const result = await call("reconciliation-flags/scan", { driverId: row.id, ...(cursor ? { cursor } : {}) });
      if (result.nextCursor) scanCursors.current[row.id] = result.nextCursor;
      else delete scanCursors.current[row.id];
      setNotice(`Inspected ${result.inspected} earnings; ${result.flagged} new Finance flags. Financial records were unchanged.${result.nextCursor ? " More remain; run the inventory again to continue." : " Inventory complete."}`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Inventory could not be completed"); }
  };

  const current = data?.tab === tab ? data : null;
  const items: Row[] = current?.items ?? [];
  const filter = (options: string[], label = "Status") => <label className="text-sm">{label}<select value={status} onChange={event => { setStatus(event.target.value); setSkip(0); }} className="mt-1 block border border-neutral-300 bg-white px-3 py-2 text-neutral-900"><option value="">All</option>{options.map(option => <option key={option} value={option}>{words(option)}</option>)}</select></label>;
  const finder = (label: string) => <label className="text-sm">{label}<input type="search" value={search} onChange={event => { setSearch(event.target.value); setSkip(0); }} className="mt-1 block border border-neutral-300 bg-white px-3 py-2 text-neutral-900"/></label>;
  const pager = current?.total > 50 && <p className="flex items-center gap-3 text-sm"><button type="button" className={button} disabled={!skip} onClick={() => setSkip(skip - 50)}>Previous</button>{skip + 1}–{skip + items.length} of {current.total}<button type="button" className={button} disabled={skip + 50 >= current.total} onClick={() => setSkip(skip + 50)}>Next</button></p>;

  function body() {
    if (!current) return <p className="text-sm text-neutral-500">Loading…</p>;
    if (tab === "Overview") {
      const payoutSum = (states: string[]) => current.payouts.filter((row: Row) => states.includes(row.status)).reduce((sum: number, row: Row) => sum + Number(row.amountMinor), 0);
      const cards: Array<[string, string, Tab]> = [
        ["Total driver earnings", rupees(current.total), "Earnings"], ["Pending verification", rupees(current.earnings.PENDING), "Earnings"], ["Available balances", rupees(current.available), "Earnings"],
        ["Payout requests open", rupees(payoutSum(["REQUESTED", "UNDER_REVIEW", "PROCESSING"])), "Payouts"], ["Paid out", rupees(payoutSum(["COMPLETED"])), "Payouts"], ["Failed or rejected payouts", rupees(payoutSum(["FAILED", "REJECTED"])), "Payouts"],
        ["Payout methods to verify", String(current.payoutMethodsPending), "Payout methods"], ["Advertisers owe", rupees(current.advertisers.outstanding), "Advertisers"], ["Collected from advertisers", rupees(current.advertisers.collected), "Advertisers"], ["Refunded", rupees(current.advertisers.refunded), "Advertisers"],
      ];
      return <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{cards.map(([label, value, target]) => <li key={label}><button type="button" onClick={() => open(target)} className="w-full border border-neutral-200 bg-white p-4 text-left text-neutral-900"><span className="block text-sm text-neutral-500">{label}</span><span className="block text-2xl font-semibold">{value}</span></button></li>)}</ul>;
    }
    if (tab === "Earnings") return <>{filter(["PENDING", "VERIFIED", "AVAILABLE", "HELD", "REVERSED"])}<Table label="Driver earnings" empty="No earnings yet." head={["Driver", "Kind", "Amount", "Status", "Recorded", ""]} rows={items.map(row => ({ key: row.id, cells: [row.driverName, words(row.type), rupees(row.amountMinor), words(row.status), when(row.createdAt), earningActions(row)] }))}/>{pager}</>;
    if (tab === "Payouts") return <>{filter(["REQUESTED", "UNDER_REVIEW", "PROCESSING", "COMPLETED", "FAILED", "REJECTED", "REVERSED"])}<Table label="Payout requests" empty="No payouts in this state." head={["Driver", "Amount", "Pay to", "Status", "Reference", "Requested", ""]} rows={items.map(row => ({ key: row.id, cells: [row.driverName, rupees(row.amountMinor), row.method ? `${row.method.type} ${row.method.maskedValue}` : "—", words(row.status), row.providerRef ?? "—", when(row.createdAt), payoutActions(row)] }))}/>{pager}</>;
    if (tab === "Payout methods") return <Table label="Payout methods to verify" empty="Nothing waiting for verification." head={["Driver", "Kind", "Account", "Added", ""]} rows={items.map(row => ({ key: row.id, cells: [row.driverName, row.type, row.maskedValue, when(row.createdAt), <div key="actions" className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => void showDetails(row)}>Show details</button><button type="button" className={button} onClick={() => confirm(`Verify ${row.driverName}'s ${row.type} account`, async () => { await call(`payout-methods/${row.id}/verify`, {}); return "Payout method verified."; }, "Someone else must approve and pay payouts to this account.")}>Verify</button><button type="button" className={button} onClick={() => confirm(`Reject ${row.driverName}'s ${row.type} account`, async () => { await call(`payout-methods/${row.id}/reject`, {}); return "Payout method rejected."; })}>Reject</button></div>] }))}/>;
    if (tab === "Compensation") return <>
      <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Plans</h2><button type="button" className={button} onClick={newPlan}>Draft a plan</button></div>
      <Table label="Compensation plans" empty="No plans. Nothing accrues until a plan is approved and assigned." head={["Plan", "Base", "Per ride", "Per ad minute", "Status", ""]} rows={plans.map(plan => ({ key: plan.id, cells: [plan.name, `${rupees(plan.rules.basePaise)} per ${plan.rules.baseBasis === "RIDE" ? "ride" : "duty session"}`, rupees(plan.rules.ridePaise), rupees(plan.rules.adPerMinutePaise), plan.approvedAt ? "approved" : "draft", plan.approvedAt ? "" : <button key="approve" type="button" className={button} onClick={() => confirm(`Approve the rates in ${plan.name}`, async () => { await call(`compensation/plans/${plan.id}/approve`, {}); return "Plan approved."; }, "Only the owner can approve pay rates.")}>Approve</button>] }))}/>
      <h2 className="font-semibold">Pay changes awaiting the owner</h2>
      <Table label="Pay changes awaiting the owner" empty="Nothing is waiting." head={["Driver", "Plan", "In force from", ""]} rows={waiting.map(row => ({ key: row.id, cells: [row.driverName, row.planName, when(row.effectiveFrom), <button key="approve" type="button" className={button} onClick={() => confirm(`Approve ${row.planName} for ${row.driverName}`, async () => { await call(`compensation/assignments/${row.id}/approve`, {}); return "Pay change approved."; }, "Only the owner can approve pay changes.")}>Approve</button>] }))}/>
      <h2 className="font-semibold">Drivers</h2>{finder("Search by name or phone")}
      <Table label="Drivers" empty="No driver matches." head={["Driver", "Phone", "Current plan", ""]} rows={items.map(row => ({ key: row.id, cells: [row.name ?? "—", row.phone ?? "—", row.plan ?? "none", driverActions(row)] }))}/>
    </>;
    if (tab === "Advertisers") return <>
      {unconfirmed.length > 0 && <><h2 className="font-semibold">Payments awaiting confirmation</h2><Table label="Payments awaiting confirmation" empty="" head={["Campaign", "Amount", "Reference", "Note", ""]} rows={unconfirmed.map(row => ({ key: row.id, cells: [row.campaignName, rupees(row.amountPaise), row.reference, row.override ? `Different amount accepted: ${row.note}` : row.note ?? "—", <div key="actions" className="flex flex-wrap gap-2">{(["confirm", "reject"] as const).map(decision => { const label = `${decision === "confirm" ? "Confirm" : "Reject"} the ${rupees(row.amountPaise)} payment for ${row.campaignName}`; return <button key={decision} type="button" className={button} onClick={() => confirm(label, async () => { await call(`payments/${row.id}/${decision}`, {}); return decision === "confirm" ? "Payment confirmed." : "Payment rejected."; }, decision === "confirm" ? "Confirm only after finding this transfer in the bank statement." : undefined)}>{decision === "confirm" ? "Confirm" : "Reject"}</button>; })}</div>] }))}/></>}
      {waiting.length > 0 && <><h2 className="font-semibold">Refunds awaiting a second person</h2><Table label="Refunds awaiting approval" empty="" head={["Campaign", "Amount", "Reference", "Reason", ""]} rows={waiting.map(row => ({ key: row.id, cells: [row.campaignName, rupees(row.amountPaise), row.reference, row.note, <div key="actions" className="flex flex-wrap gap-2">{(["approve", "reject"] as const).map(decision => <button key={decision} type="button" className={button} onClick={() => confirm(`${decision === "approve" ? "Approve" : "Reject"} the ${rupees(row.amountPaise)} refund for ${row.campaignName}`, async () => { await call(`refunds/${row.id}/${decision}`, {}); return decision === "approve" ? "Refund recorded." : "Refund rejected."; })}>{decision === "approve" ? "Approve" : "Reject"}</button>)}</div>] }))}/></>}
      {finder("Search campaign")}<Table label="Campaign billing" empty="No billed campaigns." head={["Campaign", "Funding", "Agreed", "Paid", "Outstanding", "Refunded", ""]} rows={items.map(row => ({ key: row.id, cells: [row.name, words(row.fundingStatus), row.agreedPaise === null ? "—" : rupees(row.agreedPaise), rupees(row.paidPaise), rupees(row.outstandingPaise), rupees(row.refundedPaise), <div key="actions" className="flex flex-wrap gap-2">{row.fundingStatus === "UNFUNDED" && <>{money(row, "AGREE", "Set agreed amount")}{money(row, "PAYMENT", "Record installment")}</>}{current.refundsEnabled && Number(row.paidPaise) > Number(row.refundedPaise) && money(row, "REFUND", "Request refund")}</div>] }))}/>{pager}</>;
    if (tab === "Reconciliation flags") return <><p className="text-sm">Review original records before making a separately authorized adjustment. This inventory never changes earnings, payouts or advertiser delivery.</p><Table label="Earnings requiring Finance reconciliation" empty="No reconciliation flags have been recorded." head={["Flagged", "Earning", "Kind", "Recorded amount", "Current status", "Reason"]} rows={items.map(row => ({ key: row.id, cells: [when(row.createdAt), row.entityId, row.earning ? words(row.earning.type) : "Original record unavailable", row.earning ? rupees(row.earning.amountMinor) : "Unknown", row.earning ? words(row.earning.status) : "Unknown", words(row.after?.reason ?? "Finance review required")] }))}/>{pager}</>;
    if (tab === "Reconciliation") return <>{finder("Search by name or phone")}<Table label="Drivers to reconcile" empty="No driver matches." head={["Driver", "Phone", ""]} rows={items.map(row => ({ key: row.id, cells: [row.name ?? "—", row.phone ?? "—", <div key="checks" className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => void reconcile(row)}>Reconcile</button><button type="button" className={button} onClick={() => void inventoryCancelled(row)}>Inventory cancelled earnings</button></div>] }))}/></>;
    return <><Table label="Financial audit history" empty="No financial actions yet." head={["When", "Who", "Action", "Details"]} rows={items.map(row => ({ key: row.id, cells: [when(row.createdAt), row.actor, words(row.action), <code key="details" className="block min-w-64 break-all text-xs">{row.after ? JSON.stringify(row.after) : ""}</code>] }))}/>{pager}</>;
  }

  return <div className="space-y-5">
    <PageHeader title="Finance" description="Driver earnings and payouts, and advertiser money. Payments are made outside OORO and recorded here."/>
    <nav aria-label="Finance sections" className="flex flex-wrap gap-2">{TABS.map(name => <button key={name} type="button" aria-current={tab === name ? "page" : undefined} onClick={() => open(name)} className={tab === name ? "min-h-9 bg-neutral-900 px-3 text-sm text-white" : button}>{name}</button>)}</nav>
    {error && <p role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    {ask && <form aria-label={ask.title} onSubmit={submit} className="space-y-3 border border-neutral-900 bg-white p-4 text-neutral-900">
      <h2 className="font-semibold">{ask.title}</h2>
      {ask.warning && <p className="text-sm text-amber-800">{ask.warning}</p>}
      <div className="flex flex-wrap items-end gap-3">{ask.fields.map(field => <label key={field.name} className="text-sm">{field.label}
        {field.type === "select" ? <select name={field.name} required={field.required} className="mt-1 block border border-neutral-300 px-3 py-2">{field.options?.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          : field.type === "checkbox" ? <input name={field.name} type="checkbox" className="ml-2 align-middle"/>
            : <input name={field.name} type={field.type ?? "text"} step={field.type === "number" ? "0.01" : undefined} min={field.type === "number" ? 0 : undefined} required={field.required} className="mt-1 block border border-neutral-300 px-3 py-2"/>}
      </label>)}</div>
      <div className="flex gap-2"><button type="submit" disabled={busy} className="min-h-9 bg-neutral-900 px-4 text-sm text-white disabled:opacity-50">{ask.confirm}</button><button type="button" className={button} onClick={() => setAsk(null)}>Cancel</button></div>
    </form>}
    {body()}
  </div>;
}
