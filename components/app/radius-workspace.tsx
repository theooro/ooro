"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type Application = { accountId: string; business: string; status: string };
type Booking = { id: string; accountId: string; creativeId: string; status: string; startsAt: string; endsAt: string; latitude: number; longitude: number; radiusMeters: number; budgetPaise: string; spentPaise: string };
type Delivery = { manifestVersion?: number | null; bookingId: string; displayId: string; eventId?: string; expiresAt: string; completedAt?: string; pricePaise: number };
type Policy = { latitude: number; longitude: number; coverageMeters: number; radii: number[]; pricePaise: number };
type Wallet = { policy: Policy; availablePaise: string; entries: { id: string; type: string; amountPaise: string; createdAt: string }[] };
type Creative = { id: string; fileName: string; durationSeconds: number };
type Workspace = { applications: Application[]; bookings: Booking[]; wallet?: Wallet; creatives?: Creative[] };

const base = "/api/v1/smb/";
const money = (p: string | number) => "₹" + (Number(p) / 100).toFixed(2);
const date = (d: string) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
const card = "space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800";
const field = "block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-slate-900";
const button = "rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

async function api<T>(url: string, body?: object): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result) throw new Error(result?.error?.message || (res.status === 403 ? "A verified business is required." : "Check your session and retry."));
  return result.data;
}

async function checkout(rupees: number, refresh: () => void) {
  const order = await api<{orderId:string;keyId:string;amountPaise:number}>(base+"recharge",{rupees, requestId:crypto.randomUUID()});
  if (!order.keyId.startsWith("rzp_test_")) throw new Error("Only sandbox checkout is available.");
  const sdk = window as Window & { Razorpay?: new (options: object) => { open(): void } };
  if (!sdk.Razorpay) await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Sandbox checkout unavailable."));
    document.head.appendChild(script);
  });
  if (!sdk.Razorpay) throw new Error("Checkout unavailable.");
  new sdk.Razorpay({ key: order.keyId, order_id: order.orderId, amount: order.amountPaise, currency: "INR", handler: refresh }).open();
}

function Setup({ wallet, creatives, submit }: { wallet: Wallet; creatives: Creative[]; submit: (body: object) => void }) {
  const p = wallet.policy;
  const [lat, setLat] = useState(String(p.latitude));
  const [lon, setLon] = useState(String(p.longitude));
  const [radius, setRadius] = useState(p.radii[0]);
  const scale = 111195 / p.coverageMeters * 100;
  const east = scale * Math.cos(p.latitude * Math.PI / 180);
  const x = (Number(lon) - p.longitude) * east;
  const y = (p.latitude - Number(lat)) * scale;
  const r = radius / p.coverageMeters * 100;
  const outside = !Number.isFinite(x + y) || Math.hypot(x, y) + r > 100.001;
  function book(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const ist = (key: string) => new Date(String(data.get(key)) + ":00+05:30").toISOString();
    submit({ latitude: Number(lat), longitude: Number(lon), radiusMeters: radius, creativeId: data.get("creative"),
      startsAt: ist("start"), endsAt: ist("end"), budgetPaise: Math.round(Number(data.get("budget")) * 100) });
  }
  return <form className={card} onSubmit={book}>
    <h2 className="text-lg font-semibold">Request local delivery</h2>
    <p>Choose a centre on the diagram or enter coordinates. North is up. The full circle must fit within {p.coverageMeters} m of {p.latitude}, {p.longitude}. Coverage is approximate and inventory is not guaranteed.</p>
    <svg className="mx-auto w-full max-w-64 cursor-crosshair" viewBox="-110 -110 220 220" role="img" aria-label="Operating area and selected radius" onClick={e => {
      const rect = e.currentTarget.getBoundingClientRect();
      setLon((p.longitude + ((e.clientX - rect.left) / rect.width * 220 - 110) / east).toFixed(6));
      setLat((p.latitude - ((e.clientY - rect.top) / rect.height * 220 - 110) / scale).toFixed(6));
    }}>
      <circle r="100" fill="#f1f5f9" stroke="#64748b"/><path d="M-100 0H100M0 -100V100" stroke="#cbd5e1"/>
      {Number.isFinite(x+y) && <circle cx={x} cy={y} r={r} fill={outside ? "#fecaca" : "#99f6e4"} stroke={outside ? "#991b1b" : "#115e59"}/>}
    </svg>
    {outside && <p role="alert">Selected circle exceeds the operating area.</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      <label>Latitude<input className={field} required type="number" min="-90" max="90" step="any" value={lat} onChange={e => setLat(e.target.value)}/></label>
      <label>Longitude<input className={field} required type="number" min="-180" max="180" step="any" value={lon} onChange={e => setLon(e.target.value)}/></label>
      <label>Radius<select className={field} value={radius} onChange={e => setRadius(Number(e.target.value))}>{p.radii.map(n => <option value={n} key={n}>{n} m</option>)}</select></label>
      <label>Budget in rupees<input className={field} name="budget" required type="number" step="0.01" min={p.pricePaise/100}/></label>
      <label>Starts (IST)<input name="start" className={field} type="datetime-local" required/></label>
      <label>Ends (IST, exclusive)<input name="end" className={field} type="datetime-local" required/></label>
    </div>
    <label>Approved image<select className={field} name="creative" required><option value="">Choose a creative</option>{creatives.map(c => <option key={c.id} value={c.id}>{c.fileName} · {c.durationSeconds}s</option>)}</select></label>
    <p><Link className="underline" href="/creatives">Upload an image for review</Link> · {money(p.pricePaise)} per accepted completed play in otherwise empty inventory.</p>
    <button className={button} disabled={outside || !creatives.length || Number(wallet.availablePaise) < p.pricePaise}>Submit for review</button>
  </form>;
}

export function RadiusWorkspace() {
  const [data, setData] = useState<Workspace>();
  const [report, setReport] = useState<{ id: string; rows: Delivery[] }>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const application = await api<Application | null>(base + "application");
    const view: Workspace = { applications: application ? [application] : [], bookings: [] };
    if (application?.status === "APPROVED") {
      [view.wallet, view.bookings, view.creatives] = await Promise.all([api<Wallet>(base + "wallet"), api<Booking[]>(base + "bookings"), api<Creative[]>(base + "creatives")]);
    }
    return view;
  }, []);
  const refresh = useCallback(async (action?: () => Promise<unknown>) => {
    setBusy(true); setError(""); setReport(undefined);
    try { await action?.(); setData(await load()); }
    catch (e) { setData(undefined); setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  }, [load]);
  useEffect(() => { void refresh(); }, [refresh]);
  return <main className="mx-auto max-w-4xl space-y-5">
    <div className="flex items-center justify-between gap-3"><h1 className="text-2xl font-bold">Local radius campaigns</h1><button className={button} disabled={busy} onClick={() => refresh()}>Refresh</button></div>
    {busy && <p role="status">Loading…</p>}{error && <p role="alert">{error}</p>}
    {data && <fieldset disabled={busy} className="min-w-0 space-y-5">
      {!data.applications.length && <form className={card} onSubmit={e => {
        e.preventDefault(); const business = new FormData(e.currentTarget).get("business");
        void refresh(() => api(base + "application", { business }));
      }}><label>Local business name and address<input className={field} name="business" required minLength={2} maxLength={500}/></label><button className={button}>Apply for access</button></form>}
      {data.applications.map(a => <section key={a.accountId} className={card}><h2 className="font-semibold">{a.business} · {a.status}</h2>
      </section>)}
      {data.wallet && <>
        <section className={card}><h2 className="text-xl font-semibold">Available {money(data.wallet.availablePaise)}</h2>
          <form onSubmit={e => {
            e.preventDefault(); const rupees = Number(new FormData(e.currentTarget).get("rupees"));
            void refresh(() => checkout(rupees, () => void refresh()));
          }}><label>Test recharge in rupees<input name="rupees" type="number" required min="1" max="100000" className={field}/></label><button className={button}>Open sandbox checkout</button></form>
          <p>Refresh after the provider confirms capture. Pending orders do not increase your balance.</p>
          <details><summary>Recent transactions</summary>{data.wallet.entries.map(entry => <p key={entry.id}>{date(entry.createdAt)} · {entry.type} · {money(entry.amountPaise)}</p>)}</details>
        </section>
        <Setup wallet={data.wallet} creatives={data.creatives ?? []} submit={body => refresh(() => api(base+"bookings", { ...body, requestId: crypto.randomUUID() }))}/>
      </>}
      {data.bookings.map(b => <section className={card} key={b.id}>
        <h2 className="font-semibold">{b.status === "LIVE" ? Date.parse(b.endsAt) <= Date.now() ? "ENDED" : Date.parse(b.startsAt) > Date.now() ? "SCHEDULED" : "LIVE" : b.status} · {b.radiusMeters} m · {b.latitude}, {b.longitude}</h2>
        <p>{date(b.startsAt)} – {date(b.endsAt)} IST · {money(b.spentPaise)} spent of {money(b.budgetPaise)}</p>
        <p className="break-all">Campaign {b.id} · Creative {b.creativeId}</p>
        <button className={button} onClick={() => refresh(async () => setReport({ id: b.id, rows: await api<Delivery[]>(base+"report?bookingId="+b.id) }))}>View playback evidence</button>
        {report?.id === b.id && <div className="break-all"><p>Up to 100 records. Playback does not measure people, scans or conversions.</p>
          {report.rows.map(d => <p key={d.eventId || d.displayId+d.expiresAt}>{d.completedAt ? "Accepted play · "+date(d.completedAt)+" IST · "+money(d.pricePaise)+" · "+d.eventId : Date.parse(d.expiresAt) <= Date.now() ? "Permit expired" : "Funds reserved"}{d.manifestVersion != null && " · Manifest "+d.manifestVersion}</p>)}</div>}
      </section>)}
    </fieldset>}
  </main>;
}
