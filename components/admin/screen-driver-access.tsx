"use client";

import { useEffect, useState } from "react";
import { SectionCard } from "@/components/app/app-ui";
import { exactTime } from "@/lib/admin/format";

type Access = { vehicleId: string | null; grants: { id: string; driverId: string; vehicleId: string; name: string }[] };
type Driver = { id: string; onboardingStatus: string; user: { name?: string | null; phone?: string | null } };
const button = "min-h-11 rounded-lg border border-neutral-300 px-3 text-sm font-medium disabled:opacity-50";

/** Who may run a shift, and so request dimming, on this screen. */
export function ScreenDriverAccess({ screenId }: { screenId: string }) {
  const [access, setAccess] = useState<Access | null>();
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [code, setCode] = useState<{ pairingCode: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let live = true;
    const load = async (url: string) => { const response = await fetch(url, { cache: "no-store" }); if (!response.ok) throw new Error(); return (await response.json()).data; };
    load("/api/admin/v1/access?displayId=" + encodeURIComponent(screenId)).then((data) => { if (live) setAccess(data); }).catch(() => { if (live) setAccess(null); });
    load("/api/admin/drivers").then((data: Driver[]) => { if (live) setDrivers(data.filter((driver) => driver.onboardingStatus === "APPROVED")); }).catch(() => {});
    return () => { live = false; };
  }, [screenId, revision]);

  async function send(url: string, body?: object) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const payload = await response.json().catch(() => null);
      if (!response.ok) { setMessage(payload?.error?.message || "The change was not saved."); return null; }
      setRevision((value) => value + 1);
      return payload.data;
    } catch { setMessage("Connection interrupted. Check the list before retrying."); return null; }
    finally { setBusy(false); }
  }
  const change = (driverId: string, vehicleId: string, grant: boolean) => send("/api/admin/v1/access", { driverId, vehicleId, displayId: screenId, grant });

  return <SectionCard title="Driver access" description="A driver code pairs this screen with that driver's verified vehicle and lets them run shifts on it.">
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} className={button} onClick={async () => setCode(await send(`/api/admin/screens/${screenId}/driver-pairing-code`))}>Issue driver code</button>
        {code && <p>Code <strong className="font-mono text-base">{code.pairingCode}</strong>, single use, expires {exactTime(code.expiresAt)}</p>}
      </div>
      {access === undefined ? <p>Checking access…</p> : access === null ? <p>Driver access is unavailable.</p> : <>
        {access.grants.length === 0 && <p>No driver has access.</p>}
        <ul className="space-y-2">{access.grants.map((grant) => <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3">
          <span>{grant.name}</span>
          <button type="button" disabled={busy} className={button} onClick={() => { if (confirm(`Remove ${grant.name}'s access? Any active shift ends.`)) void change(grant.driverId, grant.vehicleId, false); }}>Remove</button>
        </li>)}</ul>
        {access.vehicleId && <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void change(String(new FormData(event.currentTarget).get("driverId")), access.vehicleId!, true); }}>
          <label className="block">Add a rental or relief driver
            <select required name="driverId" className="mt-2 block min-h-11 rounded-lg border border-neutral-300 bg-white px-3">
              <option value="">Choose an approved driver</option>
              {drivers.filter((driver) => !access.grants.some((grant) => grant.driverId === driver.id)).map((driver) => <option key={driver.id} value={driver.id}>{driver.user.name || driver.user.phone || driver.id}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy} className={button}>Grant access</button>
        </form>}
      </>}
      <p role="status">{message}</p>
    </div>
  </SectionCard>;
}
