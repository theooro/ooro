"use client";

import { useCallback, useEffect, useState } from "react";

type Job = { status: string; total: number; processed: number; rejected: number; error: string | null; refused: Array<{ reason: string; screens: number }> };

/** Adds every matching screen on the server, in the background, however many there are. */
export function BulkPublish({ campaignId, search, screenType, onFinished }: { campaignId: string; search: string; screenType: string; onFinished: () => void }) {
  const [job, setJob] = useState<Job | null>(null); const [error, setError] = useState(""); const [confirming, setConfirming] = useState(false);
  const url = `/api/admin/campaigns/${campaignId}/publish-jobs`;
  const running = job?.status === "QUEUED" || job?.status === "RUNNING";
  const refresh = useCallback(async () => {
    const response = await fetch(url, { cache: "no-store" });
    if (response.ok) setJob((await response.json()).data);
  }, [url]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => { clearInterval(timer); };
  }, [running, refresh]);
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (running) setSeen(true); else if (seen && job) { setSeen(false); onFinished(); } }, [running, seen, job, onFinished]);

  async function send(method: "POST" | "DELETE") {
    setError(""); setConfirming(false);
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify({ ...(search.trim() ? { search: search.trim() } : {}), ...(screenType !== "ALL" ? { screenType } : {}) }) } : {}) });
    if (!response.ok) setError((await response.json().catch(() => null))?.error?.message || "Publishing could not be started.");
    else if (method === "POST") setSeen(true);
    await refresh();
  }

  const kind = screenType === "ALL" ? "screen" : `${screenType.replaceAll("_", " ").toLowerCase()}`;
  const scope = search.trim() ? `every available ${kind} matching “${search.trim()}”` : `every available ${kind} in the fleet`;
  return <div className="mt-3 rounded border p-3 text-sm">
    {running ? <p role="status">Publishing: {job!.processed} of {job!.total} screens. <button type="button" onClick={() => void send("DELETE")} className="underline">Stop</button></p>
      : confirming ? <p>Add {scope}? Screens registered later are not added. <button type="button" onClick={() => void send("POST")} className="font-medium underline">Add them</button> <button type="button" onClick={() => setConfirming(false)} className="underline">Cancel</button></p>
      : <button type="button" onClick={() => setConfirming(true)} className="underline">Add all matching screens (any number)</button>}
    {job && !running && <p role="status" className="mt-1 text-neutral-500">Last bulk publish: {job.status.toLowerCase()}, {job.processed - job.rejected} added of {job.total}{job.refused.map(item => `, ${item.screens} refused (${item.reason})`).join("")}.{job.error ? ` ${job.error}` : ""}</p>}
    {job && !running && job.rejected > 0 && <a href={`${url}/refused`} download className="mt-1 inline-block underline">Download refused screens and what to do (CSV)</a>}
    {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
    <p className="mt-1 text-xs text-neutral-500">Unsaved edits on this page are kept; only unsaved screen choices are replaced when publishing finishes.</p>
  </div>;
}
