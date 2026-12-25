"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, SectionCard } from "@/components/app/app-ui";
import { exactTime, relativeTime } from "@/lib/admin/format";
import { screenLayoutContract, type ScreenCapability } from "@/lib/admin/screen-layout-contract";

type News = { id: string; text: string; city?: string | null; priority: number; active: boolean };
type Screen = { screenId: string; screenName: string; city?: string | null };
type LayoutType = "V3_SPONSORED" | "FOUR_ZONE" | "AD_NAV_OFFER" | "SPLIT_50_25_25" | "FULLSCREEN_AD" | "FULLSCREEN_SERVICE" | "SPECIAL_CAMPAIGN";
type Zone = { layoutType: LayoutType; primaryWidthPercent: number; adHeightPercent: number; qrHeightPercent: number; newsScrollSpeed: number };
type Detail = { zone: Zone; capability: ScreenCapability; playback: { state: string | null; manifestVersion: number | null; lastProofAt: string | null } };
type SponsorOption = { campaignId: string; campaignName: string; creativeId: string; creativeName: string; type: "IMAGE" | "VIDEO" };
type Sponsor = { options: SponsorOption[]; current: { campaignId: string; creativeId: string } | null };

const layouts: Array<[LayoutType, string]> = [["V3_SPONSORED", "OORO V3 sponsored"], ["FOUR_ZONE", "Custom four-zone"], ["AD_NAV_OFFER", "Ad / navigation / offer (legacy)"], ["SPLIT_50_25_25", "Split 50/25/25"], ["FULLSCREEN_AD", "Fullscreen ad"], ["FULLSCREEN_SERVICE", "Fullscreen service"], ["SPECIAL_CAMPAIGN", "Special campaign"]];
const sizes = [["primaryWidthPercent", "Primary area width (%)", 55, 80], ["adHeightPercent", "Main creative height (%)", 70, 95], ["qrHeightPercent", "QR area height (%)", 25, 70], ["newsScrollSpeed", "Ticker speed", 10, 120]] as const;
const fieldClass = "mt-1.5 block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm font-normal";
const primaryButton = "min-h-11 rounded-lg bg-black px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButton = "min-h-11 shrink-0 rounded-lg border border-neutral-300 px-4 text-sm font-semibold disabled:opacity-50";
const note = "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900";
const sponsorKey = (value: { campaignId: string; creativeId: string }) => `${value.campaignId}::${value.creativeId}`;
const reason = (error: unknown) => (error instanceof Error ? error.message : "The request could not be completed.");

async function call(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.location.assign("/admin/login");
    if (body?.error?.code === "MFA_REAUTH_REQUIRED") throw new Error("Verification was cancelled. Nothing was changed.");
    throw new Error(body?.error?.message || (response.status === 403 ? "Your role is not authorized for this action." : "The request could not be completed."));
  }
  return body?.data;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-neutral-500">{label}</dt><dd className="mt-1 break-words text-sm font-medium">{children}</dd></div>;
}

export function ContentSettings({ canWriteDevice, canWriteContent }: { canWriteDevice: boolean; canWriteContent: boolean }) {
  const [screens, setScreens] = useState<Screen[] | null>(null);
  const [news, setNews] = useState<News[] | null>(null);
  const [screensError, setScreensError] = useState("");
  const [newsError, setNewsError] = useState("");
  const [screenId, setScreenId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [zone, setZone] = useState<Zone | null>(null);
  const [sponsor, setSponsor] = useState<Sponsor | null>(null);
  const [sponsorError, setSponsorError] = useState("");
  const [selection, setSelection] = useState("");
  const [revision, setRevision] = useState(0);
  const [text, setText] = useState("");
  const [city, setCity] = useState("");
  const [priority, setPriority] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadScreens = useCallback(async () => {
    setScreensError("");
    try { setScreens(await call("/api/admin/screens") ?? []); } catch (error) { setScreensError(reason(error)); }
  }, []);
  const loadNews = useCallback(async () => {
    setNewsError("");
    try { setNews(await call("/api/admin/news") ?? []); } catch (error) { setNewsError(reason(error)); }
  }, []);
  useEffect(() => { void loadScreens(); void loadNews(); }, [loadScreens, loadNews]);

  useEffect(() => {
    let active = true;
    setDetail(null); setZone(null); setDetailError(""); setSponsor(null); setSponsorError(""); setSelection("");
    if (!screenId) return;
    void call(`/api/admin/screens/${screenId}/zones`).then((data) => {
      if (!active) return;
      const loaded: Zone = { layoutType: data.layoutType ?? (data.layoutContractVersion === 3 ? "V3_SPONSORED" : "AD_NAV_OFFER"), primaryWidthPercent: data.primaryWidthPercent, adHeightPercent: data.adHeightPercent, qrHeightPercent: data.qrHeightPercent, newsScrollSpeed: data.newsScrollSpeed };
      setDetail({ zone: loaded, capability: data.capability, playback: data.playback }); setZone(loaded);
    }).catch((error) => { if (active) setDetailError(reason(error)); });
    if (canWriteContent) void call(`/api/admin/screens/${screenId}/sponsor-slot`).then((data) => {
      if (!active) return;
      const loaded: Sponsor = { options: data?.eligibleCreatives ?? [], current: data?.currentAuthorization ?? null };
      setSponsor(loaded); setSelection(loaded.current ? sponsorKey(loaded.current) : "");
    }).catch((error) => { if (active) setSponsorError(reason(error)); });
    return () => { active = false; };
  }, [screenId, revision, canWriteContent]);

  async function run(task: () => Promise<string>) {
    setBusy(true); setResult(null);
    try { setResult({ ok: true, message: await task() }); }
    catch (error) { setResult({ ok: false, message: reason(error) }); }
    finally { setBusy(false); }
  }
  const send = (url: string, method: string, body: unknown) => call(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const contract = detail ? screenLayoutContract(detail.capability) : null;
  const studioLocked = Boolean(contract?.studioOverrides && detail?.capability.studio?.mode === "STANDARD");
  const dirty = Boolean(detail && zone && JSON.stringify(zone) !== JSON.stringify(detail.zone));
  const outOfRange = zone ? sizes.filter(([key, , min, max]) => !Number.isInteger(zone[key]) || zone[key] < min || zone[key] > max) : [];
  const isV3 = zone?.layoutType === "V3_SPONSORED";
  const layoutEditable = canWriteDevice && !studioLocked && !busy;
  const canSaveLayout = layoutEditable && dirty && outOfRange.length === 0 && (!isV3 || Boolean(contract?.canSaveSponsoredLayout));
  const sponsorActive = contract?.deliveredContract === 3;
  const savedKey = sponsor?.current ? sponsorKey(sponsor.current) : "";
  const savedStillEligible = !savedKey || Boolean(sponsor?.options.some((option) => sponsorKey(option) === savedKey));
  const selectedName = screens?.find((screen) => screen.screenId === screenId)?.screenName;

  function saveLayout() {
    if (!zone) return;
    void run(async () => {
      await send(`/api/admin/screens/${screenId}/zones`, "PUT", zone);
      setRevision((value) => value + 1);
      return "Layout saved. The screen receives it on its next manifest sync.";
    });
  }
  function saveSponsor() {
    const selected = sponsor?.options.find((option) => sponsorKey(option) === selection);
    void run(async () => {
      await send(`/api/admin/screens/${screenId}/sponsor-slot`, "PUT", { campaignId: selected?.campaignId ?? null, creativeId: selected?.creativeId ?? null });
      setRevision((value) => value + 1);
      return selected ? "Sponsor placement saved. Eligibility is checked again when the manifest is built." : "Explicit sponsor selection cleared. Separately assigned eligible sponsored content can still play.";
    });
  }
  function publishNews() {
    void run(async () => {
      await send("/api/admin/news", "POST", { text, city: city.trim() || null, priority, active: true });
      setText(""); await loadNews();
      return "Announcement published.";
    });
  }
  function toggleNews(item: News) {
    void run(async () => {
      await send("/api/admin/news", "PATCH", { id: item.id, active: !item.active });
      await loadNews();
      return item.active ? "Announcement disabled." : "Announcement enabled.";
    });
  }

  return <div className="admin-content-settings space-y-5">
    <PageHeader eyebrow="Admin / Display content" title="Display content" description="Choose a screen to see its active layout, what fills each zone and whether it is in sync." />
    {result && <p role={result.ok ? "status" : "alert"} className={`break-words rounded-lg border px-4 py-3 text-sm ${result.ok ? "border-lime-200 bg-lime-50 text-lime-900" : "border-red-200 bg-red-50 text-red-900"}`}>{result.message}</p>}

    <SectionCard title="Screen">
      {screensError ? <ErrorState title="Screens could not be loaded" description={screensError} onRetry={() => void loadScreens()} />
        : !screens ? <LoadingSkeleton className="h-11 w-full" />
          : screens.length === 0 ? <EmptyState title="No screens yet" description="Add and pair a screen before configuring its layout." action={<Link href="/admin/screens" className="underline">Go to screens</Link>} />
            : <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="block min-w-0 flex-1 text-sm font-medium">Screen<select value={screenId} onChange={(event) => { setScreenId(event.target.value); setResult(null); }} className={fieldClass}><option value="">Select a screen</option>{screens.map((screen) => <option value={screen.screenId} key={screen.screenId}>{screen.screenName} · {screen.city || "City not set"}</option>)}</select></label>
              {screenId && <button type="button" onClick={() => setRevision((value) => value + 1)} className={secondaryButton}>Refresh screen</button>}
            </div>}
      {!screenId && screens && screens.length > 0 && <p className="mt-3 text-sm text-neutral-600">Select a screen to inspect its layout contract and available controls.</p>}
    </SectionCard>

    {screenId && (detailError ? <ErrorState title="Screen configuration could not be loaded" description={detailError} onRetry={() => setRevision((value) => value + 1)} />
      : !detail || !zone || !contract ? <div role="status"><span className="sr-only">Loading screen configuration…</span><LoadingSkeleton className="h-40 w-full" /></div>
        : <div className="grid items-start gap-5 xl:grid-cols-2">
          <SectionCard title="Active layout" description={`What ${selectedName ?? "this screen"} is currently sent.`}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Fact label="Delivered contract">V{contract.deliveredContract}</Fact>
              <Fact label="Layout source">{contract.studioOverrides ? "Layout Studio revision" : detail.capability.savedContractVersion === null ? "Default (nothing saved)" : layouts.find(([value]) => value === detail.zone.layoutType)?.[1]}</Fact>
              <Fact label="Sponsored slot">{detail.capability.supportsSponsoredSlot ? "Supported by player" : "Not reported by player"}</Fact>
              <Fact label="Three-zone campaign preset">{contract.supportsThreeZone ? "Supported by player" : "Needs player 0.3.4+ with sponsored slot"}</Fact>
              <Fact label="Player version">{detail.capability.appVersion || "Not reported"}</Fact>
              <Fact label="Layout Studio assignment">{detail.capability.studio ? `${detail.capability.studio.name} v${detail.capability.studio.revision}` : "None"}</Fact>
            </dl>
            {contract.issues.length > 0 && <ul className={`mt-4 space-y-2 ${note}`}>{contract.issues.map((issue) => <li key={issue.code}>{issue.message}</li>)}</ul>}
          </SectionCard>

          <SectionCard title="Playback and sync" description="Reported by the player. Nothing here is estimated.">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Fact label="Last heartbeat">{detail.capability.lastHeartbeatAt ? <><span>{relativeTime(detail.capability.lastHeartbeatAt)}</span><span className="block text-xs font-normal text-neutral-500">{exactTime(detail.capability.lastHeartbeatAt, "Asia/Kolkata")} IST</span></> : "Never"}</Fact>
              <Fact label="Reported playback state">{detail.playback.state?.replaceAll("_", " ") || "Not reported"}</Fact>
              <Fact label="Manifest version on player">{detail.playback.manifestVersion ?? "Not reported"}</Fact>
              <Fact label="Last completed proof of play">{detail.playback.lastProofAt ? relativeTime(detail.playback.lastProofAt) : "None received"}</Fact>
            </dl>
            <Link href={`/admin/screens/${screenId}`} className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">Open screen details and commands</Link>
          </SectionCard>

          <SectionCard title="Zone content" description="Main and QR areas are filled by eligible campaigns assigned to this screen.">
            {studioLocked && <p className={`mb-4 ${note}`}>Zone settings are locked because a Layout Studio revision controls this screen. <Link href="/admin/layout-studio" className="underline">Open Layout Studio</Link></p>}
            {!canWriteDevice && <p className={`mb-4 ${note}`}>Your role can view but not change screen layouts.</p>}
            <label className="block text-sm font-medium">Display layout<select value={zone.layoutType} disabled={!layoutEditable} onChange={(event) => { const layoutType = event.target.value as LayoutType; setZone(layoutType === "V3_SPONSORED" ? { ...zone, layoutType, primaryWidthPercent: 80, adHeightPercent: 85, qrHeightPercent: 50 } : { ...zone, layoutType }); }} className={fieldClass}>{layouts.map(([value, label]) => <option key={value} value={value} disabled={value === "V3_SPONSORED" && !contract.canSaveSponsoredLayout}>{label}{value === "V3_SPONSORED" && !contract.canSaveSponsoredLayout ? " (player support not reported)" : ""}</option>)}</select></label>
            {!isV3 && <div className="mt-4 grid gap-3 sm:grid-cols-2">{sizes.map(([key, label, min, max]) => <label className="block text-sm font-medium" key={key}>{label}<input type="number" min={min} max={max} disabled={!layoutEditable} value={zone[key] || ""} onChange={(event) => setZone({ ...zone, [key]: Number(event.target.value) })} className={fieldClass} /><span className="mt-1 block text-xs font-normal text-neutral-500">{min} to {max}</span></label>)}</div>}
            {outOfRange.length > 0 && <p role="alert" className="mt-3 text-sm text-red-800">Enter values within the shown ranges: {outOfRange.map(([, label]) => label).join(", ")}.</p>}
            <p className="mt-3 text-xs leading-5 text-neutral-600">Saving replaces this screen’s default and can override a campaign’s presentation choice.</p>
            <button type="button" onClick={saveLayout} disabled={!canSaveLayout} className={`${primaryButton} mt-3`}>{busy ? "Saving…" : dirty ? "Save layout" : "No layout changes"}</button>
          </SectionCard>

          <SectionCard title="Sponsored placement" description="Only approved, funded creatives with verified assets are listed. The server rechecks them at delivery.">
            {!canWriteContent ? <p className={note}>Only Admins can view or change sponsored placement.</p>
              : sponsorError ? <ErrorState title="Sponsor settings could not be loaded" description={sponsorError} onRetry={() => setRevision((value) => value + 1)} />
                : !sponsor ? <LoadingSkeleton className="h-11 w-full" />
                  : <>
                    {!sponsorActive && <p className={`mb-4 ${note}`}>This screen is not on the V3 sponsored layout, so no sponsor can be assigned yet.</p>}
                    {!savedStillEligible && <p className={`mb-4 ${note}`}>The saved sponsor is no longer eligible and is not sent to the screen.</p>}
                    <label className="block text-sm font-medium">Eligible campaign creative<select value={savedStillEligible || selection !== savedKey ? selection : ""} onChange={(event) => setSelection(event.target.value)} disabled={busy || !sponsorActive} className={fieldClass}><option value="">No sponsor assigned</option>{sponsor.options.map((option) => <option key={sponsorKey(option)} value={sponsorKey(option)}>{option.campaignName}: {option.creativeName}</option>)}</select></label>
                    {sponsorActive && sponsor.options.length === 0 && <p className="mt-3 text-sm text-neutral-600">No eligible sponsored creatives are assigned to this screen.</p>}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button type="button" onClick={saveSponsor} disabled={busy || !sponsorActive || selection === savedKey} className={primaryButton}>Save sponsor placement</button>
                      {savedKey && <button type="button" disabled={busy} onClick={() => { setSelection(""); void run(async () => { await send(`/api/admin/screens/${screenId}/sponsor-slot`, "PUT", { campaignId: null, creativeId: null }); setRevision((value) => value + 1); return "Sponsor selection cleared."; }); }} className={secondaryButton}>Clear saved sponsor</button>}
                    </div>
                  </>}
          </SectionCard>
        </div>)}

    <SectionCard title="Announcements" description="News ticker text for legacy V2 layouts, targeted globally or by city. V3 screens do not show the ticker.">
      {detail && contract && contract.deliveredContract >= 3 && <p className={`mb-4 ${note}`}>The selected screen uses V{contract.deliveredContract}, so it will not show these announcements.</p>}
      {canWriteContent ? <>
        <label className="block text-sm font-medium">Announcement<textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={500} rows={2} placeholder="Write a short passenger announcement" className={`${fieldClass} py-2`} /></label>
        <div className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_120px_auto]">
          <label className="block text-sm font-medium">City targeting<input value={city} onChange={(event) => setCity(event.target.value)} placeholder="All cities" className={fieldClass} /></label>
          <label className="block text-sm font-medium">Priority<input type="number" value={priority} onChange={(event) => setPriority(Math.trunc(Number(event.target.value)) || 0)} className={fieldClass} /></label>
          <button type="button" onClick={publishNews} disabled={busy || !text.trim()} className={primaryButton}>Publish announcement</button>
        </div>
      </> : <p className={note}>Only Admins can publish or change announcements.</p>}
      <div className="mt-5 border-t border-neutral-200 pt-4">
        {newsError ? <ErrorState title="Announcements could not be loaded" description={newsError} onRetry={() => void loadNews()} />
          : !news ? <LoadingSkeleton className="h-16 w-full" />
            : news.length === 0 ? <p className="text-sm text-neutral-600">No announcements yet.</p>
              : <ul className="divide-y divide-neutral-200">{news.map((item) => <li className="flex items-start justify-between gap-3 py-3" key={item.id}><div className="min-w-0"><p className="break-words text-sm">{item.text}</p><p className="mt-1 text-xs text-neutral-500">{item.city || "All cities"} · Priority {item.priority} · {item.active ? "Active" : "Disabled"}</p></div>{canWriteContent && <button type="button" disabled={busy} onClick={() => toggleNews(item)} className={secondaryButton}>{item.active ? "Disable" : "Enable"}</button>}</li>)}</ul>}
      </div>
    </SectionCard>
  </div>;
}
