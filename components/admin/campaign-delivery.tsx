"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageHeader, PrimaryButton, SecondaryButton } from "@/components/app/app-ui";
import { RelativeTime } from "@/components/admin/admin-ui";

const LABELS: Record<string, [string, string]> = {
  NOT_ELIGIBLE: ["Not eligible", "Blocked, disabled, under maintenance or unpaired. Fix the screen or replace it."],
  PLAYER_UPDATE_REQUIRED: ["Player update needed", "This player cannot enforce delivery limits. Update the player app."],
  NEVER_CONNECTED: ["Never connected", "The screen has not sent a heartbeat. Check installation and pairing."],
  OFFLINE: ["Offline", "No heartbeat for over 5 minutes. Check power and network."],
  STALE: ["Heartbeat late", "No heartbeat for over 90 seconds."],
  SYNC_FAILED: ["Sync failed", "The player reported that synchronising failed."],
  PLAYBACK_FAILING: ["Playback failing", "Three or more playback failures in the last hour."],
  LOW_STORAGE: ["Storage low", "Under 10% free storage."],
  GPS_STALE: ["GPS stale", "Radius delivery needs a location from the last 10 minutes."],
  SYNC_PENDING: ["Sync waiting", "A sync is queued or has been sent and not yet confirmed."],
  NO_RECENT_PLAY: ["No recent play", "Connected, but no confirmed playback of this campaign in the last hour."],
  DELIVERING: ["Delivering", "Confirmed playback in the last hour."],
  READY: ["Ready", "Connected and up to date. The campaign is not active."],
};
type Screen = { displayId: string; name: string; deviceId: string; vehicle: string | null; state: string; lastHeartbeatAt: string | null; appliedManifest: number | null; desiredManifest: number | null; lastSyncAt: string | null; syncError: string | null; lastPlayedAt: string | null; playFailures: number; storageFreePercent: number | null };
type Delivery = { campaign: { name: string; status: string }; assigned: number; matching: number; counts: Record<string, number>; rows: Screen[] };

export function CampaignDelivery({ campaignId, canRetry }: { campaignId: string; canRetry: boolean }) {
  const [data, setData] = useState<Delivery | null>(null); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [state, setState] = useState(""); const [skip, setSkip] = useState(0); const [selected, setSelected] = useState<string[]>([]); const [busy, setBusy] = useState(false);
  const url = `/api/admin/campaigns/${campaignId}/delivery`;
  const load = useCallback(async () => {
    const response = await fetch(`${url}?${new URLSearchParams({ state, skip: String(skip) })}`, { cache: "no-store" }).catch(() => null);
    const body = await response?.json().catch(() => null);
    if (response?.ok) { setData(body.data); setError(""); } else setError(body?.error?.message || "Delivery status is unavailable. Please retry.");
  }, [url, state, skip]);
  // Refreshes while the page is being looked at; a hidden tab does not poll.
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);
  const show = (next: string) => { setState(next); setSkip(0); setSelected([]); setNotice(""); };

  async function retry(body: { displayIds?: string[]; state?: string }) {
    setBusy(true); setNotice(""); setError("");
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (response?.ok) { setNotice(payload.data.queued ? `Sync requested on ${payload.data.queued} screen(s).` : "Nothing to request: those screens already have a sync waiting, or are not eligible."); setSelected([]); await load(); }
    else setError(payload?.error?.message || "The retry could not be sent.");
    setBusy(false);
  }

  if (!data) return error ? <p role="alert" className="text-sm text-red-700">{error} <button className="underline" onClick={() => void load()}>Retry</button></p> : <p role="status" className="text-sm text-neutral-500">Loading delivery status…</p>;
  const chip = (value: string, label: string, count: number) => <button key={value || "all"} type="button" aria-pressed={state === value} onClick={() => show(value)} className={`border px-3 py-2 text-left text-sm ${state === value ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}><span className="block text-lg font-semibold">{count}</span>{label}</button>;
  return <div className="space-y-5">
    <PageHeader eyebrow="Delivery control" title={data.campaign.name} description={`${data.campaign.status.toLowerCase()} campaign · ${data.assigned} assigned screen(s)`} action={<Link href={`/admin/campaigns/${campaignId}`} className="text-sm underline">Back to campaign</Link>}/>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter screens by delivery state">
      {chip("", "All screens", data.assigned)}
      {chip("PROBLEMS", "Need attention", Object.entries(data.counts).filter(([key]) => !["DELIVERING", "READY", "SYNC_PENDING"].includes(key)).reduce((sum, [, count]) => sum + count, 0))}
      {Object.entries(LABELS).filter(([key]) => data.counts[key]).map(([key, [label]]) => chip(key, label, data.counts[key]))}
    </div>
    {LABELS[state] && <p className="text-sm text-neutral-600">{LABELS[state][1]}</p>}
    {canRetry && <div className="flex flex-wrap gap-2">
      <PrimaryButton disabled={busy || !selected.length} onClick={() => void retry({ displayIds: selected })}>Retry sync on selected ({selected.length})</PrimaryButton>
      <SecondaryButton disabled={busy || !data.matching} onClick={() => void retry({ state: state || "PROBLEMS" })}>{state && state !== "PROBLEMS" ? `Retry all ${data.matching} in this view` : "Retry all needing attention"}</SecondaryButton>
    </div>}
    {notice && <p role="status" className="text-sm text-[#3f6d1d]">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="overflow-x-auto border border-neutral-200 bg-white"><table className="w-full min-w-[900px] text-left text-sm">
      <thead className="border-b text-xs uppercase text-neutral-500"><tr>{canRetry && <th className="p-3"><input type="checkbox" aria-label="Select every screen on this page" checked={data.rows.length > 0 && data.rows.every(row => selected.includes(row.displayId))} onChange={event => setSelected(event.target.checked ? data.rows.map(row => row.displayId) : [])}/></th>}<th className="p-3">Screen</th><th className="p-3">Delivery</th><th className="p-3">Heartbeat</th><th className="p-3">Manifest</th><th className="p-3">Last sync</th><th className="p-3">Last confirmed play</th></tr></thead>
      <tbody>{data.rows.map(row => <tr key={row.displayId} className="border-b align-top last:border-0">
        {canRetry && <td className="p-3"><input type="checkbox" aria-label={`Select ${row.name}`} checked={selected.includes(row.displayId)} onChange={event => setSelected(list => event.target.checked ? [...list, row.displayId] : list.filter(id => id !== row.displayId))}/></td>}
        <td className="p-3"><Link href={`/admin/screens/${row.displayId}`} className="font-medium underline">{row.name}</Link><span className="block text-xs text-neutral-500">{row.deviceId}{row.vehicle ? ` · ${row.vehicle}` : ""}</span></td>
        <td className="p-3">{LABELS[row.state]?.[0] ?? row.state}{row.syncError && <span className="block text-xs text-red-700">{row.syncError}</span>}{row.playFailures > 0 && <span className="block text-xs text-red-700">{row.playFailures} playback failure(s) in the last hour</span>}{row.storageFreePercent !== null && row.storageFreePercent < 10 && <span className="block text-xs text-red-700">{row.storageFreePercent}% storage free</span>}</td>
        <td className="p-3">{row.lastHeartbeatAt ? <RelativeTime value={row.lastHeartbeatAt}/> : "Never"}</td>
        <td className="p-3">{row.appliedManifest ?? "Not reported"}{row.desiredManifest !== null && row.desiredManifest !== row.appliedManifest && <span className="block text-xs text-neutral-500">waiting for {row.desiredManifest}</span>}</td>
        <td className="p-3">{row.lastSyncAt ? <RelativeTime value={row.lastSyncAt}/> : "None confirmed"}</td>
        <td className="p-3">{row.lastPlayedAt ? <RelativeTime value={row.lastPlayedAt}/> : "None"}</td>
      </tr>)}
      {!data.rows.length && <tr><td colSpan={canRetry ? 7 : 6} className="p-6 text-center text-neutral-500">{data.assigned ? "No screens in this view." : "No screens are assigned to this campaign."}</td></tr>}</tbody>
    </table></div>
    {data.matching > 50 && <div className="flex items-center gap-3 text-sm"><SecondaryButton disabled={!skip} onClick={() => { setSkip(skip - 50); setSelected([]); }}>Previous</SecondaryButton><span>{skip + 1}–{Math.min(skip + data.rows.length, data.matching)} of {data.matching}</span><SecondaryButton disabled={skip + 50 >= data.matching} onClick={() => { setSkip(skip + 50); setSelected([]); }}>Next</SecondaryButton></div>}
    <p className="text-xs text-neutral-500">Players do not report download progress; a creative is confirmed only when it has played.</p>
  </div>;
}
