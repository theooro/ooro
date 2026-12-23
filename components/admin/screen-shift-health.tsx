"use client";

import { useEffect, useState } from "react";
import { SectionCard } from "@/components/app/app-ui";
import { exactTime } from "@/lib/admin/format";

type Fix = { status: string; captured?: string; received?: string; accuracy?: number };
type Summary = {
  connectivity: string;
  screenGps: Fix;
  phoneGps: Fix;
  shifts: { id: string; vehicleId: string; startedAt: string; endedAt?: string }[];
};

export function ScreenShiftHealth({ screenId }: { screenId: string }) {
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
  }, [screenId]);
  return <SectionCard title="Assignment and location signals" description="Current shift only. A missing location does not establish why a device stopped reporting.">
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
  </SectionCard>;
}
