"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PageHeader, PrimaryButton, SecondaryButton, SectionCard, StatusBadge } from "@/components/app/app-ui";
import { deploymentRequestError, validateDeploymentForm } from "@/lib/admin/deviceos-deployment-form";

type Device = { id: string; displayId: string; enrollmentStatus: string; agentVersionName?: string | null; androidVersion?: string | null; manufacturer?: string | null; model?: string | null; lastSeenAt?: string | null; capabilities?: Record<string, unknown> | null; display?: { name: string; deviceId: string; state: string; vehicle?: { registrationNumber?: string | null; city?: string | null } | null } };

type InventoryItem = { id: string; packageName: string; versionCode: string; versionName?: string | null; certificateSha256?: string | null; installSource?: string | null; isCompliant: boolean; lastSeenAt?: string | null; application?: { displayName: string; packageName: string } | null };
type Application = { id: string; packageName: string; displayName: string; allowed: boolean; _count?: { releases: number; inventory: number } };
type Release = { id: string; packageName: string; versionCode: string; versionName: string; minSdk: number; targetSdk: number; sha256: string; certificateSha256: string; sizeBytes: string; approvalStatus: string };
type Deployment = { id: string; name: string; state: string; targetingMode: string; application: Application; release: Release; targetSummary: Record<string, number> };
type DeploymentDetail = { targets: Array<{ id: string; state: string; managedDevice?: { display?: { name?: string | null } | null } | null; attempts: Array<{ state: string; errorCode?: string | null; errorMessage?: string | null; installerStatus?: string | null; installerMessage?: string | null; installationResult?: { healthStatus?: string | null; installedVersionCode?: string | null } | null }> }> };
type TelemetryDevice = { id: string; displayId: string; enrollmentStatus: string; lastSeenAt?: string | null; display?: { name?: string | null; deviceId?: string | null } | null; telemetry: Record<string, unknown> };
type AuditEvent = { id: string; action: string; entityType: string; entityId: string; createdAt: string; requestId?: string | null; managedDevice?: { display?: { name?: string | null; deviceId?: string | null } | null } | null; campaign?: { name?: string | null } | null };
type EnrollmentScreen = { screenId: string; screenName: string };

type ScreenGroup = { id: string; name: string };

const json = async (url: string, init?: RequestInit) => { const response = await fetch(url, { cache: "no-store", ...init }); const body = await response.json(); if (!response.ok) { const error = new Error(body.error?.message || "DeviceOS request failed") as Error & { status?: number; code?: string }; error.status = response.status; error.code = body.error?.code; throw error; } return body.data; };

export function DeviceOsDashboard({ canEnroll = false, canRelease = false, canDeploy = false }: { canEnroll?: boolean; canRelease?: boolean; canDeploy?: boolean }) {
  const [devices, setDevices] = useState<Device[]>([]); const [applications, setApplications] = useState<Application[]>([]); const [deployments, setDeployments] = useState<Deployment[]>([]); const [screens, setScreens] = useState<EnrollmentScreen[]>([]); const [selectedScreen, setSelectedScreen] = useState(""); const [enrollment, setEnrollment] = useState<{ pairingCode: string; displayName: string; expiresAt: string } | null>(null); const [error, setError] = useState(""); const [loading, setLoading] = useState(true); const [issuing, setIssuing] = useState(false);
  const load = () => { setLoading(true); setError(""); return Promise.all([json("/api/admin/deviceos/devices"), json("/api/admin/deviceos/applications"), json("/api/admin/deviceos/deployments"), json("/api/admin/screens")]).then(([d, a, c, s]) => { setDevices(d); setApplications(a); setDeployments(c); setScreens(s); setSelectedScreen((current: string) => current || s.find((screen: EnrollmentScreen) => !d.some((device: Device) => device.displayId === screen.screenId && device.enrollmentStatus === "ENROLLED"))?.screenId || s[0]?.screenId || ""); }).catch(e => setError(e instanceof Error ? e.message : "DeviceOS data could not be loaded.")).finally(() => setLoading(false)); };
  useEffect(() => { void load(); }, []);
  async function issueEnrollmentCode() { if (!selectedScreen) return; setIssuing(true); setError(""); setEnrollment(null); try { const result = await json(`/api/admin/deviceos/displays/${encodeURIComponent(selectedScreen)}/enrollment-code`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); setEnrollment(result); } catch (e) { setError(e instanceof Error ? e.message : "Could not create the enrollment code."); } finally { setIssuing(false); } }
  return <div className="space-y-7"><PageHeader eyebrow="Admin / DeviceOS" title="Fleet application management" description="Connect the OORO agent, approve a signed release, then assign it to enrolled screens." action={canDeploy ? <PrimaryButton href="/admin/deviceos/deployments">Create deployment</PrimaryButton> : undefined}/>{error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"><span>{error}</span><button className="font-medium underline" onClick={() => void load()}>Retry</button></div>}<div className="grid gap-4 md:grid-cols-3">{[["Enrolled devices", devices.filter(d => d.enrollmentStatus === "ENROLLED").length], ["Registered applications", applications.length], ["Deployments", deployments.length]].map(([label, value]) => <div key={String(label)} className="border border-neutral-200 bg-white p-5"><p className="app-eyebrow">{label}</p><p className="mt-3 text-3xl font-medium">{loading ? "—" : value}</p></div>)}</div>
    {!loading && screens.some(screen => !devices.some(device => device.displayId === screen.screenId && device.enrollmentStatus === "ENROLLED")) && <SectionCard title="Connect a screen" description="DeviceOS is a separate OORO agent. Enrolling it adds management telemetry without replacing Screen Player or changing Device Owner policy."><ol className="grid gap-4 md:grid-cols-3"><li className="rounded-xl border border-neutral-200 p-4"><p className="app-eyebrow">01 · Choose screen</p><p className="mt-2 text-sm leading-6 text-neutral-600">Select an existing OORO screen and issue a short-lived DeviceOS-only enrollment code.</p></li><li className="rounded-xl border border-neutral-200 p-4"><p className="app-eyebrow">02 · Enroll agent</p><p className="mt-2 text-sm leading-6 text-neutral-600">Install the approved OORO DeviceOS Agent on the Android board, open it, enter the code, and tap Enroll agent. The board needs network access to the staging API.</p></li><li className="rounded-xl border border-neutral-200 p-4"><p className="app-eyebrow">03 · Release & deploy</p><p className="mt-2 text-sm leading-6 text-neutral-600">Register the app, upload its signed APK, {canRelease ? "approve the release" : "ask a Super Admin to approve the release"}, then create a deployment for this enrolled screen.</p></li></ol><div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="text-sm">OORO screen<select aria-label="Screen to enroll" value={selectedScreen} onChange={event => { setSelectedScreen(event.target.value); setEnrollment(null); }} disabled={!screens.length} className="mt-2 block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm"><option value="">{screens.length ? "Choose a screen" : "No active screens found"}</option>{screens.filter(screen => !devices.some(device => device.displayId === screen.screenId && device.enrollmentStatus === "ENROLLED")).map(screen => <option key={screen.screenId} value={screen.screenId}>{screen.screenName} · {screen.screenId.slice(-8)}</option>)}</select></label><div className="flex items-end"><SecondaryButton onClick={() => void issueEnrollmentCode()} disabled={!canEnroll || !selectedScreen || issuing}>{issuing ? "Creating code…" : canEnroll ? "Create enrollment code" : "Enrollment permission required"}</SecondaryButton></div></div>{enrollment && <div role="status" className="mt-4 rounded-xl border border-lime-300 bg-lime-50 p-4 text-lime-950"><p className="text-sm font-semibold">{enrollment.displayName} · expires {new Date(enrollment.expiresAt).toLocaleTimeString()}</p><p className="mt-2 font-mono text-3xl font-semibold tracking-[.2em]">{enrollment.pairingCode}</p><p className="mt-2 text-xs leading-5">This code is for DeviceOS enrollment only and can be used once. Treat it like a temporary credential.</p></div>}{!applications.length && <p className="mt-4 text-xs text-neutral-500">No app is registered yet. Continue to Applications after the agent is connected.</p>}</SectionCard>}
    {loading && <SectionCard title="Loading DeviceOS status"><p className="animate-pulse text-sm text-neutral-500">Checking enrolled devices, applications, and deployments…</p></SectionCard>}
    <SectionCard title="DeviceOS controls"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"><Link className="border border-neutral-200 p-4 text-sm hover:border-black" href="/admin/deviceos/devices">Devices</Link><Link className="border border-neutral-200 p-4 text-sm hover:border-black" href="/admin/deviceos/applications">Applications</Link><Link className="border border-neutral-200 p-4 text-sm hover:border-black" href="/admin/deviceos/releases">Releases</Link><Link className="border border-neutral-200 p-4 text-sm hover:border-black" href="/admin/deviceos/deployments">Deployments</Link><Link className="border border-neutral-200 p-4 text-sm hover:border-black" href="/admin/deviceos/telemetry">Telemetry</Link><Link className="border border-neutral-200 p-4 text-sm hover:border-black" href="/admin/deviceos/audit-logs">Audit logs</Link></div></SectionCard></div>;
}

export function DeviceOsTelemetry() {
  const [items, setItems] = useState<TelemetryDevice[]>([]); const [error, setError] = useState("");
  useEffect(() => { void json("/api/admin/deviceos/telemetry").then(setItems).catch(e => setError(String(e))); }, []);
  return <div className="space-y-7"><PageHeader eyebrow="Admin / DeviceOS" title="Device telemetry" description="Latest capability and telemetry payloads reported by enrolled agents."/>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<SectionCard title="Reported devices"><div className="divide-y">{items.map(item => <div className="py-4" key={item.id}><div className="flex justify-between gap-4"><div><p className="font-medium">{item.display?.name || item.displayId}</p><p className="text-xs text-neutral-500">{item.enrollmentStatus} · last seen {item.lastSeenAt ? new Date(item.lastSeenAt).toLocaleString() : "never"}</p></div><StatusBadge tone={item.enrollmentStatus === "ENROLLED" ? "yellow" : "neutral"}>{item.enrollmentStatus}</StatusBadge></div><pre className="mt-3 overflow-auto rounded bg-neutral-50 p-3 text-xs text-neutral-600">{JSON.stringify(item.telemetry, null, 2)}</pre></div>)}</div>{!items.length && <p className="py-8 text-sm text-neutral-500">No telemetry has been reported.</p>}</SectionCard></div>;
}

export function DeviceOsAuditLogs() {
  const [items, setItems] = useState<AuditEvent[]>([]); const [error, setError] = useState("");
  useEffect(() => { void json("/api/admin/deviceos/audit-logs").then(setItems).catch(e => setError(String(e))); }, []);
  return <div className="space-y-7"><PageHeader eyebrow="Admin / DeviceOS" title="Audit logs" description="Immutable administrative and device-reported DeviceOS events."/>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<SectionCard title="Recent events"><div className="divide-y">{items.map(item => <div className="py-4" key={item.id}><div className="flex flex-wrap justify-between gap-2"><p className="font-medium">{item.action}</p><time className="text-xs text-neutral-500">{new Date(item.createdAt).toLocaleString()}</time></div><p className="mt-1 text-xs text-neutral-500">{item.managedDevice?.display?.name || "System"} · {item.campaign?.name || item.entityType} · {item.entityId}</p></div>)}</div>{!items.length && <p className="py-8 text-sm text-neutral-500">No audit events have been recorded.</p>}</SectionCard></div>;
}

export function DeviceOsDevices() {
  const [items, setItems] = useState<Device[]>([]); const [inventory, setInventory] = useState<InventoryItem[]>([]); const [selected, setSelected] = useState<string | null>(null); const [error, setError] = useState("");
  const load = () => json("/api/admin/deviceos/devices").then(setItems).catch(e => setError(String(e)));
  useEffect(() => { void load(); }, []);
  async function showInventory(id: string) { try { setSelected(id); setInventory(await json(`/api/admin/deviceos/devices/${id}/inventory`)); } catch (e) { setError(String(e)); } }
  async function revoke(id: string) { if (!window.confirm("Revoke this DeviceOS credential?")) return; try { await json(`/api/admin/deviceos/devices/${id}/revoke`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); await load(); } catch (e) { setError(String(e)); } }
  async function rotate(id: string) { if (!window.confirm("Rotate this DeviceOS credential? The new token will be shown once.")) return; try { const result = await json(`/api/admin/deviceos/devices/${id}/rotate-credential`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); if (navigator.clipboard) { await navigator.clipboard.writeText(result.deviceToken); window.alert("Credential rotated. The one-time token was copied to the clipboard."); } else { window.prompt("Copy this one-time DeviceOS token now", result.deviceToken); } } catch (e) { setError(String(e)); } }
  return <div className="space-y-7"><PageHeader eyebrow="Admin / DeviceOS" title="Managed devices" description="These records are linked to existing OORO displays; no duplicate Screen Player identity is created."/><SectionCard title="Enrolled device registry" description="APK rollout requires Device Owner silent-install eligibility and a separate staging verification for the current firmware and agent. Automatic post-install rollback is unavailable; operators must retain and be prepared to deploy an approved same-signer recovery release.">{error && <p role="alert" className="mb-4 text-sm text-red-700">{error}</p>}<div tabIndex={0} role="region" aria-label="Scrollable table" className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-neutral-500"><th className="pb-3">Display</th><th className="pb-3">Agent</th><th className="pb-3">Hardware</th><th className="pb-3">Status</th><th className="pb-3"/></tr></thead><tbody>{items.map(item => { const reportedInstaller = item.capabilities?.installerCapabilities as { silentPackageInstallEligible?: boolean } | undefined; const verification = item.capabilities?.installerCapabilityVerification as { verified?: boolean } | undefined; const installerStatus = item.capabilities?.deviceOwner !== true || reportedInstaller?.silentPackageInstallEligible !== true ? "Silent install unavailable" : verification?.verified === true ? "Staging verified" : "Eligible; staging unverified"; return <tr className="border-b last:border-0" key={item.id}><td className="py-4"><p className="font-medium">{item.display?.name || item.displayId}</p><p className="font-mono text-[10px] text-neutral-400">{item.display?.deviceId}</p></td><td className="py-4">{item.agentVersionName || "—"}<span className="block text-xs text-neutral-500">{item.lastSeenAt ? new Date(item.lastSeenAt).toLocaleString() : "Never seen"}</span></td><td className="py-4">{item.manufacturer || "—"} {item.model || ""}<span className="block text-xs text-neutral-500">Android {item.androidVersion || "—"}</span><span className="block text-xs text-neutral-700">{installerStatus}</span></td><td className="py-4"><StatusBadge tone={item.enrollmentStatus === "ENROLLED" ? "yellow" : "neutral"}>{item.enrollmentStatus}</StatusBadge></td><td className="py-4 text-right"><span className="inline-flex gap-3"><button className="text-xs underline" onClick={() => void showInventory(item.id)}>Inventory</button>{item.enrollmentStatus !== "REVOKED" && <><button className="text-xs underline" onClick={() => void rotate(item.id)}>Rotate</button><button className="text-xs text-red-700 underline" onClick={() => void revoke(item.id)}>Revoke</button></>}</span></td></tr>})}</tbody></table>{!items.length && <p className="py-8 text-sm text-neutral-500">No DeviceOS enrollments reported.</p>}</div></SectionCard>{selected && <SectionCard title="Reported application inventory"><div tabIndex={0} role="region" aria-label="Scrollable table" className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-neutral-500"><th className="pb-3">Package</th><th className="pb-3">Version</th><th className="pb-3">Compliance</th><th className="pb-3">Last seen</th></tr></thead><tbody>{inventory.map(item => <tr className="border-b last:border-0" key={item.id}><td className="py-3"><p>{item.application?.displayName || "Unregistered package"}</p><p className="font-mono text-xs text-neutral-500">{item.packageName}</p></td><td className="py-3">{item.versionName || "—"} · {item.versionCode}</td><td className="py-3"><StatusBadge tone={item.isCompliant ? "yellow" : "neutral"}>{item.isCompliant ? "COMPLIANT" : "NOT COMPLIANT"}</StatusBadge></td><td className="py-3 text-xs text-neutral-500">{item.lastSeenAt ? new Date(item.lastSeenAt).toLocaleString() : "—"}</td></tr>)}</tbody></table>{!inventory.length && <p className="py-6 text-sm text-neutral-500">No inventory has been reported for this device.</p>}</div></SectionCard>}</div>;
}

export function DeviceOsApplications() {
  const [items, setItems] = useState<Application[]>([]); const [name, setName] = useState(""); const [packageName, setPackageName] = useState(""); const [error, setError] = useState("");
  const load = () => { setError(""); return json("/api/admin/deviceos/applications").then(setItems).catch((e: Error & { status?: number }) => setError(e.status === 500 ? "The application registry failed on the API. Confirm the current DeviceOS Prisma migration is applied, then retry." : e.message || "Unable to load applications.")); };
  useEffect(() => { void load(); }, []);
  async function create(event: React.FormEvent) { event.preventDefault(); setError(""); try { await json("/api/admin/deviceos/applications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name, packageName }) }); setName(""); setPackageName(""); await load(); } catch (e) { setError(String(e)); } }
  async function setAllowlisted(item: Application) { const action = item.allowed ? "block" : "allow"; if (!window.confirm(`Confirm ${action}ing ${item.packageName}?`)) return; try { await json(`/api/admin/deviceos/applications/${item.id}/allowlist`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ allowed: !item.allowed }) }); await load(); } catch (e) { setError(String(e)); } }
  return <div className="space-y-7"><PageHeader eyebrow="Admin / DeviceOS" title="Managed applications" description="Register and control the Android package allowlist before uploading immutable releases."/><SectionCard title="Register application"><form onSubmit={create} className="grid gap-4 md:grid-cols-3"><input aria-label="Application display name" className="rounded border px-3 py-2 text-sm" placeholder="Display name" value={name} onChange={e => setName(e.target.value)} required/><input aria-label="Android package name" className="rounded border px-3 py-2 font-mono text-sm" placeholder="com.example.app" value={packageName} onChange={e => setPackageName(e.target.value)} required/><PrimaryButton type="submit">Register</PrimaryButton></form>{error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}</SectionCard><SectionCard title="Application registry">{error && <div role="alert" className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><span>{error}</span><button type="button" className="shrink-0 font-medium underline underline-offset-4" onClick={() => void load()}>Retry</button></div>}<div className="divide-y">{items.map(item => <div className="flex items-center justify-between gap-4 py-4" key={item.id}><div><p className="font-medium">{item.displayName}</p><p className="font-mono text-xs text-neutral-500">{item.packageName}</p></div><div className="flex items-center gap-4 text-right text-xs text-neutral-500"><span>{item._count?.releases ?? 0} releases · {item._count?.inventory ?? 0} installs · {item.allowed ? "Allowlisted" : "Blocked"}</span><SecondaryButton onClick={() => void setAllowlisted(item)}>{item.allowed ? "Block" : "Allow"}</SecondaryButton></div></div>)}</div>{!items.length && <p className="py-8 text-sm text-neutral-500">No managed applications registered yet.</p>}</SectionCard></div>;
}

export function DeviceOsReleases() {
  const [apps, setApps] = useState<Application[]>([]); const [selected, setSelected] = useState(""); const [releases, setReleases] = useState<Release[]>([]); const [file, setFile] = useState<File | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { void json("/api/admin/deviceos/applications").then(setApps).catch(e => setError(String(e))); }, []); useEffect(() => { if (selected) void json(`/api/admin/deviceos/applications/${selected}/releases`).then(setReleases).catch(e => setError(String(e))); }, [selected]);
  async function upload(event: React.FormEvent) { event.preventDefault(); if (!file || !selected) return; setBusy(true); setError(""); try { const bytes = new Uint8Array(await file.arrayBuffer()); const chunks: string[] = []; const chunkSize = 0x8000; for (let offset = 0; offset < bytes.length; offset += chunkSize) chunks.push(String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)))); const apkBase64 = btoa(chunks.join("")); await json(`/api/admin/deviceos/applications/${selected}/releases`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apkBase64 }) }); setFile(null); const input = document.getElementById("deviceos-apk") as HTMLInputElement | null; if (input) input.value = ""; setReleases(await json(`/api/admin/deviceos/applications/${selected}/releases`)); } catch (e) { setError(String(e)); } finally { setBusy(false); } }
  async function approve(id: string) { try { await json(`/api/admin/deviceos/releases/${id}/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); setReleases(await json(`/api/admin/deviceos/applications/${selected}/releases`)); } catch (e) { setError(String(e)); } }
  return <div className="space-y-7"><PageHeader eyebrow="Admin / DeviceOS" title="APK releases" description="Uploads are private, checksum-addressed, signing-certificate validated, and immutable after registration."/><SectionCard title="Upload release"><form onSubmit={upload} className="space-y-4"><select aria-label="Application for release" className="w-full rounded border px-3 py-2 text-sm" value={selected} onChange={e => setSelected(e.target.value)}><option value="">Select application</option>{apps.map(app => <option key={app.id} value={app.id}>{app.displayName} · {app.packageName}</option>)}</select><input id="deviceos-apk" aria-label="Signed APK release file" type="file" accept=".apk,application/vnd.android.package-archive" onChange={e => setFile(e.target.files?.[0] || null)} required/><PrimaryButton type="submit" disabled={busy || !selected || !file}>{busy ? "Inspecting…" : "Upload APK"}</PrimaryButton></form>{error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}</SectionCard><SectionCard title="Immutable releases"><div className="divide-y">{releases.map(release => <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between" key={release.id}><div><p className="font-medium">v{release.versionName} · code {release.versionCode}</p><p className="text-xs text-neutral-500">minSdk {release.minSdk} · targetSdk {release.targetSdk} · cert {release.certificateSha256.slice(0, 16)}…</p><p className="font-mono text-[10px] text-neutral-400">{release.sha256}</p></div><div className="flex items-center gap-3"><StatusBadge tone={release.approvalStatus === "APPROVED" ? "yellow" : "neutral"}>{release.approvalStatus}</StatusBadge>{release.approvalStatus === "DRAFT" && <SecondaryButton onClick={() => void approve(release.id)}>Approve</SecondaryButton>}</div></div>)}</div>{selected && !releases.length && <p className="py-8 text-sm text-neutral-500">No releases registered for this application.</p>}</SectionCard></div>;
}

export function DeviceOsDeployments() {
  const emptyForm = { name: "", applicationId: "", releaseId: "", targetingMode: "DEVICES", groupId: "", city: "", targetPercentage: "", maintenanceWindowStart: "", maintenanceWindowEnd: "", maxFailureRatePercent: "10", stopOnHealthFailure: false, minimumHealthyPercent: "", acknowledgeManualRecovery: false };
  const [devices, setDevices] = useState<Device[]>([]);
  const [apps, setApps] = useState<Application[]>([]);
  const [groups, setGroups] = useState<ScreenGroup[]>([]);
  const [releases, setReleases] = useState<Release[]>([]);
  const [items, setItems] = useState<Deployment[]>([]);
  const [detail, setDetail] = useState<DeploymentDetail | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [deviceIds, setDeviceIds] = useState<string[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [screenTargetName, setScreenTargetName] = useState("");
  const prefillApplied = useRef(false);

  const load = () => Promise.all([
    json("/api/admin/deviceos/devices"),
    json("/api/admin/deviceos/applications"),
    json("/api/admin/deviceos/deployments"),
    json("/api/admin/operations"),
  ]).then(([deviceRows, appRows, deploymentRows, operations]) => {
    setDevices(deviceRows);
    setApps(appRows);
    setItems(deploymentRows);
    setGroups((operations.groups ?? []).map((group: { id: string; name: string }) => ({ id: group.id, name: group.name })));
    if (!prefillApplied.current && typeof window !== "undefined") {
      prefillApplied.current = true;
      const requestedDisplayId = new URLSearchParams(window.location.search).get("displayId");
      if (requestedDisplayId) {
        const target = (deviceRows as Device[]).find(device => device.displayId === requestedDisplayId && device.enrollmentStatus === "ENROLLED");
        if (target) {
          setDeviceIds([target.id]);
          setForm(current => ({ ...current, name: `${target.display?.name ?? "Screen"} player update`, targetingMode: "DEVICES" }));
          setScreenTargetName(target.display?.name ?? target.displayId);
        } else {
          setError("This screen is not enrolled in DeviceOS yet. Check its DeviceOS pairing and enrollment before requesting an app update.");
        }
      }
    }
  }).catch(e => setError(String(e)));

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!form.applicationId) {
      setReleases([]);
      setReleasesLoading(false);
      return;
    }
    let active = true;
    setReleases([]);
    setReleasesLoading(true);
    void json(`/api/admin/deviceos/applications/${form.applicationId}/releases`)
      .then((rows: Release[]) => { if (active) setReleases(rows.filter(item => item.approvalStatus === "APPROVED")); })
      .catch(e => { if (active) setError(String(e)); })
      .finally(() => { if (active) setReleasesLoading(false); });
    return () => { active = false; };
  }, [form.applicationId]);

  const validationErrors = validateDeploymentForm(form, apps, releases, devices, groups, deviceIds);
  const valid = Object.keys(validationErrors).length === 0;
  const enrolledDevices = devices.filter(device => device.enrollmentStatus === "ENROLLED");
  const showFieldError = (field: string) => submitAttempted && validationErrors[field]
    ? <p className="mt-1 text-xs font-medium text-red-700">{validationErrors[field]}</p>
    : null;

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setSubmitAttempted(true);
    setError("");
    if (!valid || pending) return;
    setPending(true);
    const requestKey = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(requestKey);
    const payload = {
      name: form.name.trim(),
      applicationId: form.applicationId,
      releaseId: form.releaseId,
      targetingMode: form.targetingMode,
      ...(form.targetingMode === "DEVICES" ? { deviceIds } : {}),
      ...(form.targetingMode === "GROUP" ? { groupId: form.groupId } : {}),
      ...(form.targetingMode === "CITY" ? { city: form.city.trim() } : {}),
      ...(form.targetingMode === "PERCENTAGE" ? { targetPercentage: Number(form.targetPercentage) } : {}),
      maxFailureRatePercent: Number(form.maxFailureRatePercent),
      acknowledgeManualRecovery: form.acknowledgeManualRecovery,
      healthGate: {
        stopOnHealthFailure: form.stopOnHealthFailure,
        ...(form.minimumHealthyPercent.trim() ? { minimumHealthyPercent: Number(form.minimumHealthyPercent) } : {}),
      },
      ...(form.maintenanceWindowStart ? { maintenanceWindowStart: new Date(form.maintenanceWindowStart).toISOString() } : {}),
      ...(form.maintenanceWindowEnd ? { maintenanceWindowEnd: new Date(form.maintenanceWindowEnd).toISOString() } : {}),
    };
    try {
      await json("/api/admin/deviceos/deployments", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": requestKey },
        body: JSON.stringify(payload),
      });
      setForm(emptyForm);
      setDeviceIds([]);
      setReleases([]);
      setIdempotencyKey("");
      setSubmitAttempted(false);
      await load();
    } catch (e) {
      const requestError = e as Error & { status?: number; code?: string };
      setError(deploymentRequestError(requestError.code, requestError.message));
      if (requestError.status && requestError.status < 500) setIdempotencyKey("");
    } finally {
      setPending(false);
    }
  }

  async function toggle(item: Deployment) {
    const action = item.state === "PAUSED" ? "resume" : "pause";
    try {
      await json(`/api/admin/deviceos/deployments/${item.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: action === "pause" ? JSON.stringify({ reason: "Paused by administrator" }) : "{}",
      });
      await load();
    } catch (e) { setError(String(e)); }
  }

  async function showDetail(id: string) {
    try { setDetail(await json(`/api/admin/deviceos/deployments/${id}`)); }
    catch (e) { setError(String(e)); }
  }

  return <div className="space-y-7">
    <PageHeader eyebrow="Admin / DeviceOS" title="Deployment campaigns" description="Assignments are durable in PostgreSQL and remain auditable when devices are offline."/>
    <SectionCard title="Create deployment" description="Choose an approved application release, target only installer-verified devices, and set rollout safeguards. Android 10 package rollback is not enabled or verified here: after a committed update fails health checks, recovery requires an operator to pause the rollout and deploy an approved same-signer higher-version recovery APK.">

      <form onSubmit={create} className="grid gap-4 md:grid-cols-2" noValidate>
        {submitAttempted && !valid && <p role="status" className="rounded-lg border border-amber-400/30 bg-amber-400/[.06] px-4 py-3 text-sm text-amber-100 md:col-span-2">Complete the highlighted fields to create this deployment.</p>}
        <label className="text-sm">Campaign name
          <input className="mt-1 block w-full rounded border px-3 py-2" placeholder="Campaign name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/>
          {showFieldError("name")}
        </label>
        <label className="text-sm">Application
          <select className="mt-1 block w-full rounded border px-3 py-2" value={form.applicationId} onChange={e => { setReleases([]); setForm({ ...form, applicationId: e.target.value, releaseId: "" }); }}>
            <option value="">Select application</option>
            {apps.filter(app => app.allowed).map(app => <option key={app.id} value={app.id}>{app.displayName} · {app.packageName}</option>)}
          </select>
          {!apps.some(app => app.allowed) && <p className="mt-1 text-xs text-neutral-500">No allowlisted applications are available.</p>}
          {showFieldError("applicationId")}
        </label>
        <label className="text-sm">Approved release
          <select className="mt-1 block w-full rounded border px-3 py-2 disabled:bg-neutral-100" value={form.releaseId} disabled={!form.applicationId || releasesLoading || releases.length === 0} onChange={e => setForm({ ...form, releaseId: e.target.value })}>
            <option value="">{!form.applicationId ? "Select an application first" : releasesLoading ? "Loading approved releases…" : "Select approved release"}</option>
            {releases.map(release => <option key={release.id} value={release.id}>v{release.versionName} · {release.versionCode}</option>)}
          </select>
          {form.applicationId && !releasesLoading && releases.length === 0 && <p className="mt-1 text-xs text-neutral-500">No approved releases exist for this application.</p>}
          {showFieldError("releaseId")}
        </label>
        <label className="text-sm">Targeting method
          <select className="mt-1 block w-full rounded border px-3 py-2" value={form.targetingMode} onChange={e => { setDeviceIds([]); setForm({ ...form, targetingMode: e.target.value }); }}>
            <option value="DEVICES">Individual devices</option><option value="GROUP">Device group</option><option value="CITY">City</option><option value="PERCENTAGE">Percentage cohort</option>
          </select>
          {showFieldError("targetingMode")}
        </label>
        {form.targetingMode === "DEVICES" && <label className="text-sm">Enrolled devices
          <select multiple className="mt-1 block h-32 w-full rounded border px-3 py-2" value={deviceIds} onChange={e => setDeviceIds(Array.from(e.target.selectedOptions, option => option.value))}>
            {enrolledDevices.map(device => <option key={device.id} value={device.id}>{device.display?.name || device.id}</option>)}
          </select>
          {!enrolledDevices.length && <p className="mt-1 text-xs text-neutral-500">No enrolled devices are available.</p>}
          {showFieldError("deviceIds")}
        </label>}
        {form.targetingMode === "GROUP" && <label className="text-sm">Device group
          <select className="mt-1 block w-full rounded border px-3 py-2" value={form.groupId} onChange={e => setForm({ ...form, groupId: e.target.value })}>
            <option value="">Select device group</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
          {!groups.length && <p className="mt-1 text-xs text-neutral-500">No device groups are available.</p>}
          {showFieldError("groupId")}
        </label>}
        {form.targetingMode === "CITY" && <label className="text-sm">City
          <input className="mt-1 block w-full rounded border px-3 py-2" placeholder="City" value={form.city} onChange={e => setForm({ ...form, city: e.target.value })}/>
          {showFieldError("city")}
        </label>}
        {form.targetingMode === "PERCENTAGE" && <label className="text-sm">Target cohort (%)
          <input type="number" min="1" max="100" step="1" className="mt-1 block w-full rounded border px-3 py-2" placeholder="1–100" value={form.targetPercentage} onChange={e => setForm({ ...form, targetPercentage: e.target.value })}/>
          {showFieldError("targetPercentage")}
        </label>}
        <label className="text-sm">Maximum failure rate (%)
          <input type="number" min="0" max="100" step="1" className="mt-1 block w-full rounded border px-3 py-2" value={form.maxFailureRatePercent} onChange={e => setForm({ ...form, maxFailureRatePercent: e.target.value })}/>
          {showFieldError("maxFailureRatePercent")}
        </label>
        <label className="text-sm">Minimum healthy rate (%)
          <input type="number" min="0" max="100" step="1" className="mt-1 block w-full rounded border px-3 py-2" placeholder="Optional" value={form.minimumHealthyPercent} onChange={e => setForm({ ...form, minimumHealthyPercent: e.target.value })}/>
          {showFieldError("minimumHealthyPercent")}
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.stopOnHealthFailure} onChange={e => setForm({ ...form, stopOnHealthFailure: e.target.checked })}/>Stop on health failure</label>
        <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm md:col-span-2"><input className="mt-1" type="checkbox" checked={form.acknowledgeManualRecovery} onChange={e => setForm({ ...form, acknowledgeManualRecovery: e.target.checked })}/>I understand automatic rollback is unavailable. If an update commits but fails health checks, an operator must pause the rollout and deploy a separately approved same-signer higher-version recovery APK.</label>
        <label className="text-sm">Maintenance start
          <input type="datetime-local" className="mt-1 block w-full rounded border px-3 py-2" value={form.maintenanceWindowStart} onChange={e => setForm({ ...form, maintenanceWindowStart: e.target.value })}/>
        </label>
        <label className="text-sm">Maintenance end
          <input type="datetime-local" className="mt-1 block w-full rounded border px-3 py-2" value={form.maintenanceWindowEnd} onChange={e => setForm({ ...form, maintenanceWindowEnd: e.target.value })}/>
          {showFieldError("maintenanceWindowEnd")}
        </label>
        {error && <p role="alert" className="text-sm text-red-700 md:col-span-2">{error}</p>}
        <PrimaryButton type="submit" disabled={pending || !form.acknowledgeManualRecovery}>{pending ? "Creating deployment…" : "Create deployment"}</PrimaryButton>
      </form>
    </SectionCard>
    <SectionCard title="Campaign history"><div className="divide-y">{items.map(item => <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between" key={item.id}><div><p className="font-medium">{item.name}</p><p className="text-xs text-neutral-500">{item.application.displayName} · v{item.release.versionName} · {item.targetingMode}</p><p className="mt-1 text-xs text-neutral-500">{Object.entries(item.targetSummary || {}).map(([state, count]) => `${state}: ${count}`).join(" · ") || "No target events"}</p></div><div className="flex items-center gap-3"><StatusBadge tone={item.state === "ACTIVE" ? "yellow" : "neutral"}>{item.state}</StatusBadge><SecondaryButton onClick={() => void showDetail(item.id)}>View logs</SecondaryButton>{["ACTIVE", "PAUSED"].includes(item.state) && <SecondaryButton onClick={() => void toggle(item)}>{item.state === "PAUSED" ? "Resume" : "Pause"}</SecondaryButton>}</div></div>)}</div>{!items.length && <p className="py-8 text-sm text-neutral-500">No deployment campaigns created.</p>}</SectionCard>
    {detail && <SectionCard title="Installation logs"><div className="divide-y">{detail.targets.map(target => { const attempt = target.attempts[0]; return <div className="py-3 text-sm" key={target.id}><div className="flex justify-between gap-4"><span>{target.managedDevice?.display?.name || "Managed device"}</span><StatusBadge tone={target.state === "HEALTHY" ? "yellow" : "neutral"}>{target.state}</StatusBadge></div><p className="mt-1 text-xs text-neutral-500">{attempt?.installerStatus || "No installer result"}{attempt?.installationResult?.healthStatus ? ` · health ${attempt.installationResult.healthStatus}` : ""}{attempt?.errorCode ? ` · ${attempt.errorCode}` : ""}</p>{attempt?.errorMessage && <p className="mt-1 text-xs text-red-700">{attempt.errorMessage}</p>}</div>; })}</div></SectionCard>}
  </div>;
}
