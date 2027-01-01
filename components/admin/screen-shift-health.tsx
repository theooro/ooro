"use client";

import { useEffect, useState } from "react";
import { SectionCard } from "@/components/app/app-ui";
import { exactTime } from "@/lib/admin/format";

type Fix = { status: string; captured?: string; received?: string; accuracy?: number };
type Summary = {
  brightness?: {
    status: string; commandType: string; acknowledgedAt?: string; expiresAt: string;
    payload: { day?: number; night?: number; start?: number; end?: number };
  };
  connectivity: string;
  screenGps: Fix;
  phoneGps: Fix;
  shifts: { id: string; vehicleId: string; startedAt: string; endedAt?: string }[];
};

export function ScreenShiftHealth({ screenId, canManage }: { screenId: string; canManage: boolean }) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [summary, setSummary] = useState<Summary | null>();
  useEffect(() => {
    const abort = new AbortController();
    let timer: number;
    async function update() {
      try {
        const res = await fetch("/api/admin/v1/shifts?summary=1&displayId=" + encodeURIComponent(screenId),
          { cache: "no-store", signal: abort.signal });
        if (!res.ok) throw new Error();
        const { data } = await res.json();
        if (!abort.signal.aborted) setSummary(data);
      } catch {
        if (!abort.signal.aborted) setSummary(null);
      } finally {
        if (!abort.signal.aborted) timer = window.setTimeout(update, 30000);
      }
    }
    void update();
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [screenId, revision]);
  const latest = summary?.brightness;
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const minutes = (key: string) => {
      const [hour, minute] = String(fields.get(key)).split(":").map(Number);
      return hour * 60 + minute;
    };
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/v1/brightness", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayId: screenId, requestId: crypto.randomUUID(),
          start: minutes("start"), end: minutes("end"), day: Number(fields.get("day")), night: Number(fields.get("night")) }),
      });
      if (!response.ok) {
        setMessage(response.status === 409 ? "Check pairing, calibrated limits and start times." : "Unable to queue this schedule.");
        return;
      }
      setRevision(v => v + 1);
      setMessage("Schedule submitted. Check the player acknowledgement below.");
    } catch { setMessage("Connection interrupted. Check the current request before retrying."); }
    finally { setSaving(false); }
  }
  return <><SectionCard title="Assignment and location signals" description="Current shift only. A missing location does not establish why a device stopped reporting.">
    {!summary ? <p>{summary === null ? "Shift details unavailable" : "Checking assignment…"}</p> :
      <div className="space-y-3 text-sm">
        {summary.phoneGps.status === "FRESH" && summary.connectivity !== "ONLINE" &&
          <p role="status" className="rounded bg-amber-50 p-3 text-amber-950">Recent phone fix with no recent screen heartbeat. Check the screen and connection.</p>}
        {([["Screen", summary.screenGps], ["Driver phone", summary.phoneGps]] as const).map(([name, fix]) =>
          <p key={name}>{name} · {fix.status === "MISSING" ? "No authorized sample" : fix.status}
            {fix.captured && <> · Captured {exactTime(fix.captured)} · Received {exactTime(fix.received)} · ±{fix.accuracy} m</>}</p>)}
        <details><summary>Vehicle shift history</summary>
          {summary.shifts.length === 0 && <p>No recorded shifts</p>}
          {summary.shifts.map(s => <p className="break-all" key={s.id}>{s.vehicleId} · {exactTime(s.startedAt)} – {s.endedAt ? exactTime(s.endedAt) : "Active"}</p>)}
        </details>
      </div>}
  </SectionCard>
  <SectionCard title="Window brightness" description="Times use IST. The player adjusts its Android window. Physical panel brightness is unverified.">
    {canManage && <form onSubmit={save} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {(["day","night"] as const).map((period, index) => <div key={period} className="contents">
        <label className="text-sm font-medium capitalize">{period} starts
          <input required type="time" name={index ? "end" : "start"} className="mt-2 block w-full border border-neutral-300 bg-white px-3"/>
        </label>
        <label className="text-sm font-medium capitalize">{period} level (%)
          <input required type="number" min={1} max={100} name={period} className="mt-2 block w-full border border-neutral-300 bg-white px-3"/>
        </label>
      </div>)}
      <div className="col-span-full flex flex-wrap items-center gap-3">
        <button disabled={saving} className="rounded-xl bg-black px-5 py-3 text-sm font-medium text-white disabled:opacity-50">{saving ? "Submitting…" : "Queue schedule"}</button>
        <span role="status" className="text-sm">{message}</span>
      </div>
    </form>}
    <div className="mt-4 rounded-xl bg-neutral-50 px-4 py-3 text-sm">
      {latest ? <>
        <strong>{latest.commandType === "WINDOW_SCHEDULE" ? "Window schedule" : "Temporary dim"}</strong>
        {latest.payload.day != null && <> · Day {latest.payload.day}% · Night {latest.payload.night}%</>}
        <p className="mt-1 text-neutral-600">{latest.status === "ACKNOWLEDGED" && latest.acknowledgedAt ?
          "Player acknowledged at " + exactTime(latest.acknowledgedAt) :
          (["QUEUED","DELIVERED","RECEIVED","PROCESSING"].includes(latest.status) && Date.parse(latest.expiresAt) <= Date.now() ? "Expired" : latest.status)}</p>
      </> : summary ? "No brightness request recorded" : "Request history unavailable"}
    </div>
  </SectionCard></>;
}
