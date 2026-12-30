"use client";
import { useCallback, useEffect, useState } from "react";
import { screenWidgetTypes, screenWidgetsSchema, type ScreenWidget } from "@/apps/api/src/domain/screen-os-widgets";

type Source = { id: string; name: string; sourceUrl: string; permittedTypes: string[]; revokedAt: string | null };
type Cohort = { id: string; name: string; targets: Array<{ displayId: string; name: string; state: string; revision: number }> };
type Configuration = { widgetPlacement?: { layout: string; hasNavigationSlot: boolean; deviceVisibility: string }; revision: number; widgets: ScreenWidget[]; deliveredWidgets: unknown[]; technicianEnabled: boolean; technicianUserIds: string[]; recoveryCodesRemaining: number; updatesPaused: boolean; maintenanceWindowStart: string | null; maintenanceWindowEnd: string | null; reportedCapabilities: unknown; capabilitiesReportedAt: string | null };
async function call<T>(url: string, method = "GET", value?: unknown): Promise<T> {
  const result = await fetch(url, { method, headers: { "Content-Type": "application/json" }, cache: "no-store", ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
  const payload = await result.json();
  if (!result.ok) throw new Error(payload.error?.message ?? "Screen configuration request failed");
  return payload.data as T;
}
const field = "mt-1 w-full rounded border px-3 py-2";
export function ScreenOsConfiguration({ screenId, canManage, canApproveSources, canProvisionTechnicians = canApproveSources }: { screenId: string; canManage: boolean; canApproveSources: boolean; canProvisionTechnicians?: boolean }) {
  const base = `/api/admin/screens/${screenId}/screen-os`;
  const [config, setConfig] = useState<Configuration | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [widgets, setWidgets] = useState<ScreenWidget[]>([]);
  const [groups, setGroups] = useState<Array<{ id: string; name: string; _count: { members: number } }>>([]);
  const [groupId, setGroupId] = useState("");
  const [cohort, setCohort] = useState<Cohort | null>(null);
  const [publishedCohort, setPublishedCohort] = useState<number | null>(null);
  const [technicians, setTechnicians] = useState("");
  const [recovery, setRecovery] = useState<string[]>([]);
  const [code, setCode] = useState<{ code: string; validUntil: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState({ name: "", sourceUrl: "", approvalEvidence: "", maxAgeSeconds: 900, permittedTypes: [] as string[] });
  const load = useCallback(async () => {
    const [next, approved] = await Promise.all([call<Configuration>(base), call<Source[]>("/api/admin/widget-sources")]);
    setConfig(next); setWidgets(next.widgets); setSources(approved); setTechnicians(next.technicianUserIds.join(", "));
  }, [base]);
  useEffect(() => { void load().catch(error => setMessage(error.message)); }, [load]);
  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(() => setCode(null), Math.max(0, Date.parse(code.validUntil) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [code]);
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await action(); await load(); setMessage("Saved. The screen receives changes at its next authenticated sync."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Request failed"); }
    finally { setBusy(false); }
  }
  async function reviewGroup(id: string) {
    setGroupId(id); setCohort(null); setPublishedCohort(null);
    if (!id) return;
    setBusy(true);
    try { setCohort(await call<Cohort>(`/api/admin/widget-cohorts/${id}`)); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Group targets are unavailable"); }
    finally { setBusy(false); }
  }
  const update = (index: number, values: Partial<ScreenWidget>) => setWidgets(items => items.map((widget, at) => at === index ? { ...widget, ...values } : widget));
  return <section className="mt-8 space-y-6 rounded-xl border bg-white p-5" aria-label="Screen OS configuration">
    <h2 className="text-xl font-semibold">Screen OS configuration</h2>
    {message && <p role="status" className="rounded border p-3 text-sm">{message}</p>}
    {!config ? <p>Screen configuration is unavailable until the API connects.</p> : <>
      <p className="text-sm text-neutral-600">{config.widgetPlacement ? `${config.widgetPlacement.layout}: ${config.widgetPlacement.hasNavigationSlot ? "navigation slot available" : "no widget slot; cards will be hidden"}. ` : ""}{config.deliveredWidgets.length} fresh approved cards eligible for delivery. Cards rotate in layouts with a navigation slot. Publication does not establish physical visibility.</p>
      <fieldset disabled={!canManage || busy} className="space-y-4"><legend className="font-semibold">Widget content</legend>
        {widgets.map((widget, index) => <fieldset key={widget.id} className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2"><legend>Card {index + 1}</legend>
          <label>Type<select className={field} value={widget.type} onChange={event => update(index, { type: event.target.value as ScreenWidget["type"], sourceId: "" })}>{screenWidgetTypes.map(type => <option key={type}>{type}</option>)}</select></label>
          <label>Approved source<select className={field} value={widget.sourceId} onChange={event => update(index, { sourceId: event.target.value })}><option value="">Choose source</option>{sources.filter(item => !item.revokedAt && item.permittedTypes.includes(widget.type)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Title<input maxLength={60} className={field} value={widget.title} onChange={event => update(index, { title: event.target.value })}/></label>
          <label>Sponsor label<input maxLength={40} className={field} value={widget.sponsorLabel ?? ""} onChange={event => update(index, { sponsorLabel: event.target.value || undefined })}/></label>
          <label className="sm:col-span-2">Lines (up to four, 90 characters each)<textarea rows={4} className={field} value={widget.lines.join("\n")} onChange={event => update(index, { lines: event.target.value.split("\n") })}/></label>
          <label>HTTPS QR destination<input type="url" className={field} value={widget.qrUrl ?? ""} onChange={event => update(index, { qrUrl: event.target.value || undefined })}/></label>
          <label>Source updated at (ISO timestamp)<input className={field} placeholder="YYYY-MM-DDTHH:mm:ssZ" value={widget.updatedAt ?? ""} onChange={event => update(index, { updatedAt: event.target.value || undefined })}/></label>
          <label>Valid until (ISO timestamp)<input className={field} placeholder="YYYY-MM-DDTHH:mm:ssZ" value={widget.validUntil ?? ""} onChange={event => update(index, { validUntil: event.target.value || undefined })}/></label>
          <label>Daily start (Asia/Kolkata)<input type="time" className={field} value={widget.showFrom ?? ""} onChange={event => update(index, { showFrom: event.target.value || undefined })}/></label>
          <label>Daily end (Asia/Kolkata)<input type="time" className={field} value={widget.showUntil ?? ""} onChange={event => update(index, { showUntil: event.target.value || undefined })}/></label>
          <button type="button" className="rounded border px-3 py-2" onClick={() => setWidgets(items => items.filter((_, at) => at !== index))}>Remove card {index + 1}</button>
        </fieldset>)}
        <p className="text-sm">Use authorized content snapshots with their original timestamps. Live data providers must be approved before their content is published. Driver cards cannot contain contact details.</p>
        <div className="flex gap-3"><button type="button" className="rounded border px-3 py-2" disabled={widgets.length >= 12} onClick={() => setWidgets(items => [...items, { id: crypto.randomUUID(), type: "ANNOUNCEMENT", sourceId: "", title: "", lines: [] }])}>Add card</button><button type="button" className="rounded border px-3 py-2" onClick={() => void run(async () => { const parsed = screenWidgetsSchema.safeParse(widgets); if (!parsed.success) throw new Error(parsed.error.issues.map(issue => issue.message).join("; ")); await call(base + "/widgets", "PUT", { revision: config.revision, widgets: parsed.data }); })}>Publish widgets</button></div>
      </fieldset>
      <details><summary className="cursor-pointer font-semibold">Publish widgets to a screen group</summary><fieldset disabled={!canManage || busy} className="mt-3 space-y-3"><legend>Group targeting</legend>
        <p className="text-sm">This replaces the widget list on every reviewed screen. A changed target list or saved configuration stops publication for the whole group.</p>
        <button type="button" className="rounded border px-3 py-2" onClick={() => { setBusy(true); void call<typeof groups>("/api/admin/widget-cohorts").then(setGroups).catch(error => setMessage(error.message)).finally(() => setBusy(false)); }}>Load screen groups</button>
        <label className="block">Screen group<select className={field} value={groupId} onChange={event => void reviewGroup(event.target.value)}><option value="">Choose a group</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name} ({group._count.members} screens)</option>)}</select></label>
        <button type="button" disabled={!groupId} className="rounded border px-3 py-2" onClick={() => void reviewGroup(groupId)}>Refresh reviewed targets</button>
        {cohort && <><p>{cohort.targets.length} screens in {cohort.name}</p><ul className="max-h-48 overflow-auto text-sm">{cohort.targets.map(target => <li key={target.displayId}>{target.name} · {target.state}</li>)}</ul><button type="button" className="rounded border px-3 py-2" disabled={!cohort.targets.length} onClick={() => void run(async () => { const parsed = screenWidgetsSchema.safeParse(widgets); if (!parsed.success) throw new Error(parsed.error.issues.map(issue => issue.message).join("; ")); const result = await call<{ publishedScreens: number }>(`/api/admin/widget-cohorts/${cohort.id}/widgets`, "PUT", { widgets: parsed.data, targets: cohort.targets.map(({ displayId, revision }) => ({ displayId, revision })) }); setPublishedCohort(result.publishedScreens); })}>Publish current widgets to reviewed group</button></>}
        {publishedCohort !== null && <p role="status">Published widgets to {publishedCohort} screens. Changes arrive at each screen’s next authenticated sync.</p>}
      </fieldset></details>
      <details><summary className="cursor-pointer font-semibold">Technician access</summary><div className="mt-3 space-y-3"><p>{config.technicianEnabled ? "Provisioned" : "Locked"} · {config.recoveryCodesRemaining} recovery entries remain. Recovery is enforced locally by this APK; device audit upload requires a later player integration.</p><label>Authorized technician user IDs (comma separated)<input disabled={!canProvisionTechnicians || busy} className={field} value={technicians} onChange={event => setTechnicians(event.target.value)}/></label>
        {canProvisionTechnicians && <div className="flex gap-3"><button disabled={busy} className="rounded border px-3 py-2" onClick={() => void run(async () => { const result = await call<{ recoveryCodes: string[] }>(base + "/technician", "POST", { enabled: true, technicianUserIds: technicians.split(",").map(value => value.trim()).filter(Boolean) }); setRecovery(result.recoveryCodes); setCode(null); })}>Provision / rotate access</button><button disabled={busy} className="rounded border px-3 py-2" onClick={() => void run(async () => { await call(base + "/technician", "POST", { enabled: false, technicianUserIds: [] }); setRecovery([]); setCode(null); })}>Withdraw access</button></div>}
        <button disabled={busy || !config.technicianEnabled} className="rounded border px-3 py-2" onClick={() => { setBusy(true); void call<{ code: string; validUntil: string }>(base + "/technician/code", "POST", {}).then(setCode).catch(error => setMessage(error.message)).finally(() => setBusy(false)); }}>View current code (audited)</button>
        {code && <p role="status">Code: <strong>{code.code}</strong> · window ends {code.validUntil} <button onClick={() => setCode(null)}>Hide</button></p>}
        {recovery.length > 0 && <div role="status"><p>Recovery codes shown once. Store privately before closing.</p><ul>{recovery.map(value => <li key={value}><code>{value}</code></li>)}</ul><button onClick={() => setRecovery([])}>Hide recovery codes</button></div>}
      </div></details>
      {canApproveSources && <details><summary className="cursor-pointer font-semibold">Device update controls</summary><form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); void run(async () => { await call(base + "/update-controls", "PUT", { updatesPaused: data.get("paused") === "on", maintenanceWindowStart: data.get("start") || null, maintenanceWindowEnd: data.get("end") || null }); }); }}><label className="block"><input type="checkbox" name="paused" defaultChecked={config.updatesPaused}/> Pause OTA updates for this device</label><label className="block">Maintenance start (ISO timestamp)<input name="start" className={field} defaultValue={config.maintenanceWindowStart ?? ""}/></label><label className="block">Maintenance end (ISO timestamp)<input name="end" className={field} defaultValue={config.maintenanceWindowEnd ?? ""}/></label><p className="text-sm">Self-updates require an explicit device window and an approved rollout. Pause takes effect on the next API request; it cannot recall an APK already downloaded.</p><button disabled={busy} className="rounded border px-3 py-2">Save update controls</button></form></details>}
      <details><summary className="cursor-pointer font-semibold">Reported screen capabilities</summary><p className="mt-2 text-sm">Last report: {config.capabilitiesReportedAt ?? "Not reported"}. Hardware acceptance remains separate.</p><pre className="max-h-64 overflow-auto text-xs">{JSON.stringify(config.reportedCapabilities, null, 2)}</pre></details>
    </>}
    {canApproveSources && <details><summary className="cursor-pointer font-semibold">Approve content sources</summary><form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); void run(async () => { await call("/api/admin/widget-sources", "POST", source); setSource({ name: "", sourceUrl: "", approvalEvidence: "", maxAgeSeconds: 900, permittedTypes: [] }); }); }}><label className="block">Source name<input required className={field} value={source.name} onChange={event => setSource(current => ({ ...current, name: event.target.value }))}/></label><label className="block">Source HTTPS URL<input required type="url" className={field} value={source.sourceUrl} onChange={event => setSource(current => ({ ...current, sourceUrl: event.target.value }))}/></label><label className="block">License or editorial authorization evidence<textarea required minLength={20} className={field} value={source.approvalEvidence} onChange={event => setSource(current => ({ ...current, approvalEvidence: event.target.value }))}/></label><label className="block">Maximum source age (seconds, 60–86400)<input required type="number" min={60} max={86400} className={field} value={source.maxAgeSeconds} onChange={event => setSource(current => ({ ...current, maxAgeSeconds: Number(event.target.value) }))}/></label><fieldset><legend>Authorized widget types</legend><div className="grid gap-2 sm:grid-cols-3">{screenWidgetTypes.map(type => <label key={type}><input type="checkbox" checked={source.permittedTypes.includes(type)} onChange={event => setSource(current => ({ ...current, permittedTypes: event.target.checked ? [...current.permittedTypes, type] : current.permittedTypes.filter(item => item !== type) }))}/> {type}</label>)}</div></fieldset><button disabled={busy} className="rounded border px-3 py-2">Approve source</button></form><ul className="mt-3 space-y-2">{sources.map(item => <li key={item.id}>{item.name} · {item.revokedAt ? "Withdrawn" : "Approved"} {!item.revokedAt && <button disabled={busy} className="rounded border px-2 py-1" onClick={() => void run(async () => { await call(`/api/admin/widget-sources/${item.id}/revoke`, "POST", {}); })}>Withdraw {item.name}</button>}</li>)}</ul></details>}
  </section>;
}
