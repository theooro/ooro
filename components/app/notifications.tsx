"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PageHeader, SecondaryButton } from "@/components/app/app-ui";

type Variant = "customer" | "admin";
type Item = { id: string; type: string; severity: string; title: string; body: string; campaignId: string | null; createdAt: string; resolvedAt: string | null; read: boolean };
type Page = { total: number; unread: number; items: Item[] };

const api = (variant: Variant) => variant === "admin" ? "/api/admin/notifications" : "/api/notifications";
const DELIVERY = ["DELIVERY_FAILURE", "SCREEN_OUTAGE", "UNDER_DELIVERY"];
function link(variant: Variant, item: Item) {
  if (variant === "admin") {
    if (item.campaignId) return `/admin/campaigns/${item.campaignId}${DELIVERY.includes(item.type) ? "/delivery" : ""}`;
    return item.type === "CREATIVE_SUBMITTED" ? "/admin/creatives" : null;
  }
  if (item.type === "LOW_BALANCE") return "/billing";
  if (item.campaignId) return `/campaigns/${item.campaignId}`;
  return item.type === "CREATIVE_REVIEWED" ? "/creatives" : null;
}

/** Unread count in the top bar. Refreshes each minute while the tab is visible. */
export function NotificationBell({ variant }: { variant: Variant }) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let stopped = false;
    const load = () => { if (document.visibilityState !== "visible") return; void fetch(api(variant), { cache: "no-store" }).then(response => response.ok ? response.json() : null).then(body => { if (!stopped && body) setUnread(body.data.unread); }).catch(() => undefined); };
    load();
    const timer = setInterval(load, 60_000);
    window.addEventListener("ooro:notifications", load);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener("ooro:notifications", load); };
  }, [variant]);
  return <Link href={variant === "admin" ? "/admin/notifications" : "/notifications"} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className="relative rounded p-2 hover:bg-black/5"><Bell size={18}/>{unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">{unread > 99 ? "99+" : unread}</span>}</Link>;
}

export function NotificationList({ variant }: { variant: Variant }) {
  const [page, setPage] = useState<Page | null>(null); const [error, setError] = useState(""); const [unreadOnly, setUnreadOnly] = useState(false); const [skip, setSkip] = useState(0);
  const load = useCallback(async () => {
    const response = await fetch(`${api(variant)}?${new URLSearchParams({ unread: String(unreadOnly), skip: String(skip) })}`, { cache: "no-store" }).catch(() => null);
    const body = await response?.json().catch(() => null);
    if (response?.ok) { setPage(body.data); setError(""); } else setError(body?.error?.message || "Notifications are unavailable.");
  }, [variant, unreadOnly, skip]);
  useEffect(() => { void load(); }, [load]);
  async function mark(ids?: string[]) {
    const response = await fetch(api(variant), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ids ? { ids } : {}) }).catch(() => null);
    if (!response?.ok) { setError("Could not mark as read."); return; }
    window.dispatchEvent(new Event("ooro:notifications"));
    await load();
  }
  return <div className="space-y-5">
    <PageHeader title={variant === "admin" ? "Operational alerts" : "Notifications"} description={variant === "admin" ? "Items that need attention across campaigns and screens." : "Updates about your campaigns and account."} action={<SecondaryButton disabled={!page?.unread} onClick={() => void mark()}>Mark all read</SecondaryButton>}/>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unreadOnly} onChange={event => { setUnreadOnly(event.target.checked); setSkip(0); }}/>Unread only</label>
    {error && <p role="alert" className="text-sm text-red-700">{error} <button className="underline" onClick={() => void load()}>Retry</button></p>}
    {!page && !error && <p role="status" className="text-sm text-neutral-500">Loading…</p>}
    {page && !page.items.length && <p className="border border-dashed border-neutral-300 p-6 text-sm text-neutral-500">Nothing to show.</p>}
    <ul className="space-y-2">{page?.items.map(item => { const href = link(variant, item); return <li key={item.id} className={`border p-4 text-sm ${item.read || item.resolvedAt ? "border-neutral-200 bg-white text-neutral-600" : "border-neutral-400 bg-white"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="font-semibold">{item.severity === "CRITICAL" ? "Urgent: " : ""}{item.title}{!item.read && !item.resolvedAt && <span className="ml-2 text-xs font-normal text-red-700">New</span>}{item.resolvedAt && <span className="ml-2 text-xs font-normal text-[#3f6d1d]">Resolved</span>}</p><time dateTime={item.createdAt} className="text-xs text-neutral-500">{new Date(item.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}</time></div>
      <p className="mt-1">{item.body}</p>
      <div className="mt-2 flex gap-4">{href && <Link className="underline" href={href}>Open</Link>}{!item.read && <button type="button" className="underline" onClick={() => void mark([item.id])}>Mark read</button>}</div>
    </li>; })}</ul>
    {page && page.total > 50 && <div className="flex items-center gap-3 text-sm"><SecondaryButton disabled={!skip} onClick={() => setSkip(skip - 50)}>Newer</SecondaryButton><span>{skip + 1}–{skip + page.items.length} of {page.total}</span><SecondaryButton disabled={skip + 50 >= page.total} onClick={() => setSkip(skip + 50)}>Older</SecondaryButton></div>}
  </div>;
}
