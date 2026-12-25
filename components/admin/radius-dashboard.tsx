"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ConfirmDialog, Drawer, EmptyState, ErrorState, LoadingSkeleton, MetricCard, PageHeader, PrimaryButton, SecondaryButton, StatusBadge, Tabs } from "@/components/app/app-ui";
import { campaignState, centre, deliveryStatus, filterCampaigns, istTime, money, remainingPaise, stateLabels, type Application, type Booking, type Filters, type Overview } from "@/lib/admin/radius-dashboard";

const endpoint = "/api/admin/v1/radius";
type Failure = { status: number; message: string };
type Decision = { kind: "business" | "booking"; id: string; status: string; title: string; description: string };
type Wallet = { availablePaise: string; differencePaise: string; entries: { id: string; type: string; amountPaise: string; createdAt: string }[]; orders: { id: string; createdAt: string; amountPaise: string }[] };

async function call<T>(url: string, body?: object): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
  const payload = await res?.json().catch(() => null);
  if (res?.ok && payload) return payload.data;
  const status = res?.status ?? 0;
  const fallback = status === 401 ? "Your admin session has expired. Sign in again." : status === 403 ? "Your role does not allow this." : "The radius service could not be reached. Try again.";
  throw { status, message: payload?.error?.message || fallback } satisfies Failure;
}

const failure = (error: unknown): Failure => error && typeof error === "object" && "message" in error ? error as Failure : { status: 0, message: "Request failed." };

function Fields({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">{items.map(([label, value]) => <div className="min-w-0" key={label}><dt className="text-xs text-neutral-500">{label}</dt><dd className="mt-1 break-words text-neutral-900">{value}</dd></div>)}</dl>;
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: [string, string][] }) {
  return <label className="block min-w-0 text-xs text-neutral-500">{label}<select value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900"><option value="">All</option>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
}

export function RadiusDashboard() {
  const [data, setData] = useState<Overview>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<Failure>();
  const [tab, setTab] = useState("campaigns");
  const [filters, setFilters] = useState<Filters>({ query: "", state: "", brand: "", centre: "" });
  const [selected, setSelected] = useState("");
  const [confirming, setConfirming] = useState<Decision>();
  const [wallet, setWallet] = useState<{ business: string; data?: Wallet; error?: string }>();

  const load = useCallback(async (action?: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    let actionError: Failure | undefined;
    try { await action?.(); } catch (e) { actionError = failure(e); }
    try { setData(await call<Overview>(endpoint)); }
    catch (e) { const next = failure(e); if (next.status === 401 || next.status === 403) setData(undefined); actionError ??= next; }
    setError(actionError); setBusy(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const decide = ({ kind, id, status }: Decision) => { setConfirming(undefined); void load(() => call(endpoint, { kind, id, status })); };
  const inspect = async (application: Application) => {
    setWallet({ business: application.business });
    try { setWallet({ business: application.business, data: await call<Wallet>(`${endpoint}?wallet=${application.accountId}`) }); }
    catch (e) { setWallet({ business: application.business, error: failure(e).message }); }
  };

  const brandName = (organizationId: string) => data?.organizations.find((o) => o.id === organizationId)?.name;
  const businessName = (accountId: string) => data?.applications.find((a) => a.accountId === accountId)?.business;
  const title = (b: Booking) => brandName(b.organizationId) ?? businessName(b.accountId) ?? "Unknown business";
  const badge = (b: Booking) => <StatusBadge tone={campaignState(b) === "ACTIVE" ? "yellow" : "neutral"}>{stateLabels[campaignState(b)]}</StatusBadge>;
  const unique = (values: [string, string][]) => [...new Map(values)];

  function bookingActions(b: Booking) {
    const ended = Date.parse(b.endsAt) <= Date.now();
    const ask = (status: string, verb: string, description: string) => setConfirming({ kind: "booking", id: b.id, status, title: `${verb} this campaign?`, description });
    return <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <PrimaryButton disabled={busy || ended || b.status === "LIVE"} onClick={() => decide({ kind: "booking", id: b.id, status: "LIVE", title: "", description: "" })}>Approve and set live</PrimaryButton>
        <SecondaryButton disabled={busy || ended || b.status !== "LIVE"} onClick={() => ask("PAUSED", "Pause", "No new plays will be permitted until it is set live again.")}>Pause</SecondaryButton>
        <SecondaryButton disabled={busy || b.status === "REJECTED"} onClick={() => ask("REJECTED", "Reject", "The campaign stops receiving plays. Recorded playback and charges are kept.")}>Reject</SecondaryButton>
      </div>
      {ended && <p className="text-xs text-neutral-500">This campaign has ended, so it cannot be set live or paused.</p>}
    </div>;
  }

  function campaigns(view: Overview) {
    if (!view.bookings.length) return <EmptyState title="No radius campaigns yet" description="Campaigns appear here after a verified brand applies for local radius access, you approve the business, and it submits a booking with an approved image and a funded balance." action={view.totals.pendingApplications ? <PrimaryButton onClick={() => setTab("businesses")}>Review business applications</PrimaryButton> : undefined} />;
    const rows = filterCampaigns(view, filters);
    const set = (key: keyof Filters) => (value: string) => setFilters((current) => ({ ...current, [key]: value }));
    return <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="block min-w-0 text-xs text-neutral-500">Search<input type="search" value={filters.query} onChange={(event) => set("query")(event.target.value)} placeholder="Brand, business, creative or ID" className="mt-1 block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900" /></label>
        <Select label="Status" value={filters.state} onChange={set("state")} options={Object.entries(stateLabels)} />
        <Select label="Brand" value={filters.brand} onChange={set("brand")} options={unique(view.bookings.map((b) => [b.organizationId, title(b)]))} />
        <Select label="Campaign centre" value={filters.centre} onChange={set("centre")} options={unique(view.bookings.map((b) => [centre(b), `${centre(b)} · ${businessName(b.accountId) ?? "Unknown"}`]))} />
      </div>
      {view.totals.bookings > view.bookings.length && <p className="text-xs text-neutral-500">Listing and filtering the latest {view.bookings.length} of {view.totals.bookings} campaigns. Summary counts include all of them.</p>}
      {!rows.length ? <EmptyState title="No campaigns match" description="Change or clear the search and filters." action={<SecondaryButton onClick={() => setFilters({ query: "", state: "", brand: "", centre: "" })}>Clear filters</SecondaryButton>} />
        : <ul className="grid gap-3 xl:grid-cols-2">{rows.map((b) => {
          const delivery = deliveryStatus(b, view);
          const proof = view.proof.find((p) => p.bookingId === b.id);
          return <li key={b.id} data-testid="radius-campaign" className="min-w-0 space-y-4 rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h2 className="break-words text-base font-medium">{title(b)}</h2><p className="break-words text-xs text-neutral-500">{businessName(b.accountId)}</p></div>{badge(b)}</div>
            <p className="text-sm"><span className="font-medium">{delivery.label}.</span> <span className="text-neutral-500">{delivery.detail}</span></p>
            <Fields items={[
              ["Schedule (IST)", `${istTime(b.startsAt)} to ${istTime(b.endsAt)}`],
              ["Target", `${b.radiusMeters} m around ${centre(b)}`],
              ["Budget", money(b.budgetPaise)],
              ["Spent / remaining", `${money(b.spentPaise)} / ${money(remainingPaise(b))}`],
              ["Accepted plays", proof?.plays ?? 0],
              ["Screens that played", proof?.screens ?? 0],
            ]} />
            <SecondaryButton onClick={() => { setError(undefined); setSelected(b.id); }}>View details and actions</SecondaryButton>
          </li>;
        })}</ul>}
    </div>;
  }

  function businesses(view: Overview) {
    if (!view.applications.length) return <EmptyState title="No business applications" description="Verified brands apply for local radius access from their own workspace. Applications to review appear here." />;
    return <div className="space-y-3">
      {view.totals.applications > view.applications.length && <p className="text-xs text-neutral-500">Showing the latest {view.applications.length} of {view.totals.applications} applications.</p>}
      <ul className="space-y-3">{view.applications.map((a) => {
        const ask = (status: string, verb: string, description: string) => setConfirming({ kind: "business", id: a.accountId, status, title: `${verb} ${a.business}?`, description });
        return <li key={a.accountId} className="min-w-0 space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 break-words text-base font-medium">{a.business}</h2><StatusBadge tone={a.status === "APPROVED" ? "yellow" : "neutral"}>{a.status === "PENDING" ? "Pending review" : a.status[0] + a.status.slice(1).toLowerCase()}</StatusBadge></div>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton disabled={busy || a.status === "APPROVED"} onClick={() => decide({ kind: "business", id: a.accountId, status: "APPROVED", title: "", description: "" })}>Approve business</PrimaryButton>
            <SecondaryButton disabled={busy || a.status === "REJECTED"} onClick={() => ask("REJECTED", "Reject", "The business loses radius access and its live campaigns are paused.")}>Reject</SecondaryButton>
            <SecondaryButton disabled={busy || a.status === "SUSPENDED"} onClick={() => ask("SUSPENDED", "Suspend", "The business loses radius access and its live campaigns are paused.")}>Suspend</SecondaryButton>
            <SecondaryButton onClick={() => void inspect(a)}>Inspect wallet</SecondaryButton>
          </div>
        </li>;
      })}</ul>
    </div>;
  }

  function detail(view: Overview, b: Booking) {
    const proof = view.proof.find((p) => p.bookingId === b.id);
    const creative = view.creatives.find((c) => c.id === b.creativeId);
    const delivery = deliveryStatus(b, view);
    const permits = view.deliveries.filter((d) => d.bookingId === b.id);
    return <Drawer title={title(b)} onClose={() => setSelected("")}>
      <div className="space-y-6">
        <div className="space-y-2">{badge(b)}<p className="text-sm"><span className="font-medium">{delivery.label}.</span> <span className="text-neutral-500">{delivery.detail}</span></p></div>
        {bookingActions(b)}
        {error && <p role="alert" className="text-sm text-red-800">{error.message}</p>}
        <Fields items={[
          ["Business", businessName(b.accountId) ?? "Unknown"],
          ["Creative", creative ? `${creative.fileName} · ${creative.durationSeconds ?? "?"} s · ${creative.status.replaceAll("_", " ").toLowerCase()}` : "Not found"],
          ["Starts (IST)", istTime(b.startsAt)],
          ["Ends (IST)", istTime(b.endsAt)],
          ["Centre", centre(b)],
          ["Radius", `${b.radiusMeters} m`],
          ["Budget", money(b.budgetPaise)],
          ["Remaining", money(remainingPaise(b))],
          ["Spent", money(b.spentPaise)],
          ["Reserved by open permits", money(proof?.reservedPaise ?? 0)],
          ["Price per completed play", money(b.pricePaise)],
          ["Campaign ID", <span className="break-all" key="id">{b.id}</span>],
        ]} />
        <section className="space-y-2"><h3 className="text-sm font-medium">Proof of play</h3>
          <Fields items={[["Accepted plays", proof?.plays ?? 0], ["Charged", money(proof?.chargedPaise ?? 0)], ["Screens that played", proof?.screens ?? 0], ["Last accepted play (IST)", proof?.lastCompletedAt ? istTime(proof.lastCompletedAt) : "None"]]} />
          <p className="text-xs text-neutral-500">Playback does not measure people, scans or conversions.</p>
        </section>
        <section className="space-y-2"><h3 className="text-sm font-medium">Eligible screens</h3>
          <p className="text-sm text-neutral-500">A per-campaign list is not available. Each request is checked live: a radius-enabled screen with a recent heartbeat, an active driver shift, an accurate GNSS fix inside this circle and an empty full-screen slot.</p>
        </section>
        <section className="space-y-2"><h3 className="text-sm font-medium">Recent permits</h3>
          <p className="text-xs text-neutral-500">Only this campaign&apos;s entries among the latest 100 permits across all campaigns. Use the totals above for complete figures.</p>
          {permits.length ? <ul className="divide-y divide-neutral-200 text-sm">{permits.map((d) => <li className="break-words py-2" key={d.eventId || d.displayId + d.issuedAt}>{d.completedAt ? `Accepted play · ${istTime(d.completedAt)} · ${money(d.pricePaise)}` : Date.parse(d.expiresAt) <= Date.now() ? `Permit expired · ${istTime(d.issuedAt)}` : `Funds reserved · ${istTime(d.issuedAt)}`}<span className="block break-all text-xs text-neutral-500">Screen {d.displayId}{d.manifestVersion != null && ` · Manifest ${d.manifestVersion}`}</span></li>)}</ul> : <p className="text-sm text-neutral-500">None in the recent window.</p>}
        </section>
      </div>
    </Drawer>;
  }

  const open = data?.bookings.find((b) => b.id === selected);
  // Overlays stay outside the spaced column so its margins do not offset them.
  return <><div className="min-w-0 space-y-6">
    <PageHeader title="Local radius campaigns" description="Review local businesses and their radius bookings, and check delivery against recorded proof of play." action={<SecondaryButton disabled={busy} onClick={() => void load()}>{busy ? "Refreshing…" : "Refresh"}</SecondaryButton>} />
    {error && <ErrorState title={error.status === 401 ? "Sign in required" : error.status === 403 && !data ? "You do not have access" : "Request failed"} description={error.message} onRetry={error.status === 401 || error.status === 403 ? undefined : () => void load()} />}
    {error?.status === 401 && <Link className="inline-flex min-h-11 items-center text-sm underline" href="/admin/login">Go to admin sign in</Link>}
    {!data && busy && <div role="status" className="space-y-3"><span className="sr-only">Loading radius campaigns</span><LoadingSkeleton className="h-24 w-full" /><LoadingSkeleton className="h-48 w-full" /></div>}
    {data && <>
      {!data.policy && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Radius delivery is disabled (RADIUS_DISABLED): the API has no valid radius policy (OORO_RADIUS_POLICY). Existing records can be reviewed, but campaigns cannot be set live or delivered.</p>}
      <section aria-label="Campaign summary" className="space-y-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MetricCard label="Active" value={data.counts.active} />
          <MetricCard label="Scheduled" value={data.counts.scheduled} />
          <MetricCard label="Paused" value={data.counts.paused} />
          <MetricCard label="Completed" value={data.counts.completed} />
          <MetricCard label="Pending review" value={data.counts.pending} detail={`${data.totals.pendingApplications} business applications pending`} />
          <MetricCard label="Rejected" value={data.counts.rejected} detail={data.counts.expired ? `${data.counts.expired} expired unreviewed` : undefined} />
          <MetricCard label="Radius screens" value={data.screens.radiusCapable} detail={`${data.screens.online} seen in the last 90 seconds`} />
          <MetricCard label="Policy rate" value={data.policy ? money(data.policy.pricePaise) : "Not set"} detail={data.policy ? `Per completed play · ${data.policy.coverageMeters} m coverage` : undefined} />
        </div>
        <div className="rounded-2xl border border-neutral-200 bg-white p-4"><Fields items={[["Approved budget", money(data.totals.budgetPaise)], ["Spent", money(data.totals.spentPaise)], ["Remaining", money(remainingPaise(data.totals))]]} /><p className="mt-2 text-xs text-neutral-500">Across all live and paused campaigns, including ended ones.</p></div>
      </section>
      <Tabs active={tab} onChange={setTab} items={[{ id: "campaigns", label: `Campaigns (${data.totals.bookings})` }, { id: "businesses", label: `Business applications (${data.totals.applications})` }]} />
      {tab === "campaigns" ? campaigns(data) : businesses(data)}
    </>}
  </div>
    {data && open && detail(data, open)}
    {wallet && <Drawer title="Radius wallet" onClose={() => setWallet(undefined)}>
      <div className="space-y-4 text-sm">
        <p className="break-words font-medium">{wallet.business}</p>
        {wallet.error ? <p role="alert" className="text-red-800">{wallet.error}</p> : !wallet.data ? <LoadingSkeleton className="h-24 w-full" /> : <>
          <Fields items={[["Available", money(wallet.data.availablePaise)], ["Ledger difference", money(wallet.data.differencePaise)]]} />
          {wallet.data.differencePaise !== "0" && <p role="alert" className="text-red-800">Review this balance before approving delivery.</p>}
          {wallet.data.orders.map((o) => <p key={o.id}>Awaiting capture · {money(o.amountPaise)} · {istTime(o.createdAt)}</p>)}
          {wallet.data.entries.length ? <ul className="divide-y divide-neutral-200">{wallet.data.entries.map((e) => <li className="py-2" key={e.id}>{istTime(e.createdAt)} · {e.type === "RADIUS_CREDIT" ? "Recharge" : "Completed play"} · {money(e.amountPaise)}</li>)}</ul> : <p className="text-neutral-500">No radius transactions yet.</p>}
        </>}
      </div>
    </Drawer>}
    {confirming && <ConfirmDialog tone="danger" title={confirming.title} description={confirming.description} onClose={() => setConfirming(undefined)} onConfirm={() => decide(confirming)} />}
  </>;
}
