"use client";
import { useEffect, useState } from "react";

type Assignment = { id: string; state: string; revision: { revision: number }; display: { id: string; name: string }; compatibility: { status?: string; acknowledgedAt?: string; errorCode?: string } };
export function LayoutDeliveryControl({ layoutId, versions, canPublish }: { layoutId: string; versions: Array<{id:string;revision:number}>; canPublish: boolean }) {
  const [target, setTarget] = useState("");
  const [vehicles, setVehicles] = useState(false);
  const [revision, setRevision] = useState("");
  const [rows, setRows] = useState<Assignment[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    async function refresh() {
      try {
        const [catalog, response] = await Promise.all([fetch('/api/admin/layout-studio', {cache:'no-store'}), fetch(`/api/admin/layout-studio/${layoutId}/assignments`, {cache:'no-store'})]);
        if (!response.ok || !catalog.ok) throw new Error('Layout synchronization status unavailable');
        const [c, r] = await Promise.all([catalog.json(), response.json()]);
        if (live) { setEnabled(c.data.liveAssignmentEnabled === true); setRows(r.data.assignments); }
      } catch { if (live) setMessage('Layout synchronization status unavailable'); }
    }
    void refresh(); const timer = window.setInterval(() => void refresh(), 10000);
    return () => { live = false; window.clearInterval(timer); };
  }, [layoutId]);
  async function assign() {
    setBusy(true);
    try {
      const ids = [...new Set(target.split(',').map(v=>v.trim()).filter(Boolean))];
      const response = await fetch(`/api/admin/layout-studio/${layoutId}/assign`, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({revisionId:revision || versions[0]?.id, [vehicles?'vehicleIds':'displayIds']:ids})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Layout assignment failed');
      setMessage(`Revision queued for ${result.data.assignments.length} screen(s). Awaiting device acknowledgement.`);
      const status = await fetch(`/api/admin/layout-studio/${layoutId}/assignments`,{cache:'no-store'});
      if (status.ok) setRows((await status.json()).data.assignments);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Layout assignment failed'); }
    finally { setBusy(false); }
  }
  const displays = [...new Set(rows.map(r=>r.display.id))];
  return <section aria-label="Live layout delivery" className="mt-4 space-y-3 border-t border-white/10 pt-4 text-xs">
    <h3>Screen synchronization</h3>
    {!enabled && <p>Live assignments require environment activation.</p>}
    <label className="block">Target IDs (comma separated)<input aria-label="Layout target IDs" className="mt-1 w-full rounded bg-black p-2" value={target} onChange={e=>setTarget(e.target.value)}/></label>
    <label className="block"><input type="checkbox" checked={vehicles} onChange={e=>setVehicles(e.target.checked)}/> Target vehicle group</label>
    <label className="block">Published revision<select aria-label="Delivery revision" className="mt-1 w-full bg-black p-2" value={revision || versions[0]?.id || ''} onChange={e=>setRevision(e.target.value)}>{versions.map(v=><option key={v.id} value={v.id}>Revision {v.revision}</option>)}</select></label>
    <button disabled={!canPublish || !enabled || busy || !target.trim() || !versions.length} onClick={()=>void assign()} className="rounded border border-white/20 px-3 py-2 disabled:opacity-40">Apply selected revision / rollback</button>
    <p role="status">{message}</p>
    {displays.map(id=>{const history=rows.filter(r=>r.display.id===id); const desired=history.find(r=>r.state==='ACTIVE'); const applied=history.find(r=>r.compatibility.status==='APPLIED'); return <div key={id} className="rounded border border-white/10 p-2"><p>{history[0].display.name}</p><p>Desired: {desired?.revision.revision ?? 'none'} · Applied: {applied?.revision.revision ?? 'unreported'}</p><p>{desired?.compatibility.status ?? 'REVOKED'} {desired?.compatibility.errorCode ?? ''}</p><p>Last acknowledgement: {desired?.compatibility.acknowledgedAt ?? 'pending'}</p></div>;})}
  </section>;
}
