"use client";

import { useEffect, useState } from "react";
import { PageHeader, SectionCard } from "@/components/app/app-ui";
import { AdminSubnav } from "./admin-ui";

type News = { id: string; text: string; city?: string | null; priority: number; active: boolean; startsAt?: string | null; endsAt?: string | null };
type Screen = { screenId: string; screenName: string; city?: string | null };
type LayoutType = "V3_SPONSORED" | "FOUR_ZONE" | "AD_NAV_OFFER" | "SPLIT_50_25_25" | "FULLSCREEN_AD" | "FULLSCREEN_SERVICE" | "SPECIAL_CAMPAIGN";
type Zone = { layoutType: LayoutType; primaryWidthPercent: number; adHeightPercent: number; qrHeightPercent: number; newsScrollSpeed: number; layoutContractVersion: number | null; playerSupportsSponsoredSlot: boolean };
type SponsorOption = { campaignId: string; campaignName: string; creativeId: string; creativeName: string; type: "IMAGE" | "VIDEO"; assetId: string; checksum: string };
type SponsorAuthorization = { campaignId: string; creativeId: string; contractVersion: number; slotId: string } | null;

const initialZone: Zone = { layoutType: "AD_NAV_OFFER", primaryWidthPercent: 67, adHeightPercent: 86, qrHeightPercent: 47, newsScrollSpeed: 42, layoutContractVersion: null, playerSupportsSponsoredSlot: false };
const fieldClass = "mt-1.5 min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none transition focus:border-[#dfff00] focus:ring-2 focus:ring-[#dfff00]/20";
const primaryButton = "inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--brand-yellow)] px-4 text-sm font-semibold text-black transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50";

export function ContentSettings() {
  const [news, setNews] = useState<News[]>([]);
  const [screens, setScreens] = useState<Screen[]>([]);
  const [screenId, setScreenId] = useState("");
  const [text, setText] = useState("");
  const [city, setCity] = useState("");
  const [priority, setPriority] = useState(0);
  const [zone, setZone] = useState<Zone>(initialZone);
  const [savedContractVersion, setSavedContractVersion] = useState<number | null>(null);
  const [sponsorOptions, setSponsorOptions] = useState<SponsorOption[]>([]);
  const [sponsorAuthorization, setSponsorAuthorization] = useState<SponsorAuthorization>(null);
  const [sponsorSelection, setSponsorSelection] = useState("");

  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingScreen, setLoadingScreen] = useState(false);
  const [savingSponsor, setSavingSponsor] = useState(false);
  const v3Supported = zone.layoutContractVersion !== null;
  const isV3 = zone.layoutType === "V3_SPONSORED";
  const isV3Active = savedContractVersion === 3;
  const canActivateSponsoredSlot = v3Supported && zone.playerSupportsSponsoredSlot;
  const sponsorKey = (value: Pick<SponsorOption, "campaignId" | "creativeId">) => `${value.campaignId}::${value.creativeId}`;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [newsResponse, screenResponse] = await Promise.all([
        fetch("/api/admin/news", { cache: "no-store" }),
        fetch("/api/admin/screens", { cache: "no-store" }),
      ]);
      const [newsBody, screenBody] = await Promise.all([newsResponse.json(), screenResponse.json()]);
      if (!newsResponse.ok || !screenResponse.ok) throw new Error("Could not load display content. Retry or contact an administrator.");
      setNews(newsBody.data || []);
      setScreens(screenBody.data || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load display content.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    let active = true;

    setZone(initialZone);
    setSavedContractVersion(null);
    setSponsorOptions([]);
    setSponsorAuthorization(null);
    setSponsorSelection("");
    if (!screenId) return () => { active = false; };
    setLoadingScreen(true);

    setError("");
    setSaved("");
    fetch(`/api/admin/screens/${screenId}/zones`, { cache: "no-store" }).then(async zoneResponse => {
      const zoneBody = await zoneResponse.json();
      if (!zoneResponse.ok) throw new Error(zoneBody.error?.message || "Screen layout could not be loaded.");
      if (!active) return;
      if (zoneBody.data) {
        const version = Number.isInteger(zoneBody.data.layoutContractVersion) ? zoneBody.data.layoutContractVersion : null;
        setZone({ layoutType: zoneBody.data.layoutType ?? (version === 3 ? "V3_SPONSORED" : "AD_NAV_OFFER"), primaryWidthPercent: zoneBody.data.primaryWidthPercent ?? 67, adHeightPercent: zoneBody.data.adHeightPercent ?? 86, qrHeightPercent: zoneBody.data.qrHeightPercent ?? 47, newsScrollSpeed: zoneBody.data.newsScrollSpeed ?? 42, layoutContractVersion: version, playerSupportsSponsoredSlot: zoneBody.data.playerSupportsSponsoredSlot === true });
        setSavedContractVersion(version);
      }
    }).catch(caught => {
      if (active) setError(caught instanceof Error ? caught.message : "Screen configuration could not be loaded.");
    }).finally(() => { if (active) setLoadingScreen(false); });

    return () => { active = false; };
  }, [screenId]);

  useEffect(() => {
    if (!screenId || !isV3) return;
    let active = true;
    fetch(`/api/admin/screens/${screenId}/sponsor-slot`, { cache: "no-store" }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "Sponsor settings could not be loaded.");
      if (!active) return;
      const options = (body.data?.eligibleCreatives || []) as SponsorOption[];
      const authorization = (body.data?.currentAuthorization || null) as SponsorAuthorization;
      setSponsorOptions(options); setSponsorAuthorization(authorization);
      if (authorization) {
        const selected = options.find(option => option.campaignId === authorization.campaignId && option.creativeId === authorization.creativeId);
        setSponsorSelection(selected ? sponsorKey(selected) : "");
      }
    }).catch(caught => { if (active) setError(caught instanceof Error ? caught.message : "Sponsor settings could not be loaded."); });
    return () => { active = false; };
  }, [screenId, isV3]);

  async function createNews() {
    setError(""); setSaved("");
    const response = await fetch("/api/admin/news", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, city: city || null, priority, active: true }) });
    const body = await response.json();
    if (!response.ok) { setError(body.error?.message || "Announcement could not be saved."); return; }
    setText(""); setSaved("Announcement published."); await load();
  }

  async function toggleNews(item: News) {
    setError(""); setSaved("");
    const response = await fetch("/api/admin/news", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: item.id, active: !item.active }) });
    const body = await response.json();
    if (!response.ok) { setError(body.error?.message || "Announcement could not be updated."); return; }
    setSaved(item.active ? "Announcement disabled." : "Announcement enabled."); await load();
  }

  async function saveZone() {
    if (!screenId) return;
    setError(""); setSaved("");
    const payload = { layoutType: zone.layoutType, primaryWidthPercent: zone.primaryWidthPercent, adHeightPercent: zone.adHeightPercent, qrHeightPercent: zone.qrHeightPercent, newsScrollSpeed: zone.newsScrollSpeed };
    const response = await fetch(`/api/admin/screens/${screenId}/zones`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const body = await response.json();
    if (!response.ok) { setError(body.error?.message || "Screen layout could not be saved."); return; }
    setSavedContractVersion(body.data.layoutContractVersion);
    setSaved("Layout saved. The screen will receive it on its next manifest sync.");
  }

  async function saveSponsorPlacement() {
    if (!screenId || !isV3) return;
    setError(""); setSaved(""); setSavingSponsor(true);
    const selected = sponsorOptions.find(option => sponsorKey(option) === sponsorSelection);
    const payload = selected ? { campaignId: selected.campaignId, creativeId: selected.creativeId } : { campaignId: null, creativeId: null };
    try {
      const response = await fetch(`/api/admin/screens/${screenId}/sponsor-slot`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "Sponsor placement could not be saved.");
      setSponsorAuthorization(selected ? { campaignId: selected.campaignId, creativeId: selected.creativeId, contractVersion: 1, slotId: "V3_SPONSOR" } : null);
      setSaved(selected ? "Sponsor placement saved. Server eligibility is checked again when the manifest is built." : "Explicit sponsor selection cleared; separately assigned eligible sponsored content can still play.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Sponsor placement could not be saved."); }
    finally { setSavingSponsor(false); }
  }

  const currentAuthorizationIsEligible = sponsorAuthorization && sponsorOptions.some(option => option.campaignId === sponsorAuthorization.campaignId && option.creativeId === sponsorAuthorization.creativeId);

  return <div className="admin-content-settings space-y-7 sm:space-y-8">
    <PageHeader eyebrow="Admin / Display content" title="Display content" description="Manage the screen layout and the content that appears in each zone." />
    <AdminSubnav />
    <section className="rounded-2xl border border-white/10 bg-[#191f24] p-5 sm:p-6" aria-labelledby="sponsored-placement-title">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div><p className="app-eyebrow">Screen placement</p><h2 id="sponsored-placement-title" className="mt-2 text-lg font-semibold text-neutral-100">V3 sponsored placement</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-neutral-400">Choose an eligible approved image for the screen’s sponsored region. Approval, funding, verified assets and player capability are checked again at delivery. A separately assigned sponsored image is used when no explicit placement is selected.</p></div><span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-3 py-1.5 text-xs font-semibold ${isV3 && canActivateSponsoredSlot ? "border-lime-400/30 bg-lime-400/10 text-lime-200" : "border-amber-400/30 bg-amber-400/10 text-amber-200"}`}>{isV3Active ? "V3 configuration saved" : isV3 && !canActivateSponsoredSlot ? "V3 selected · player support unverified" : isV3 ? "V3 selected · save to activate" : "Legacy layout active"}</span></div>
      {!v3Supported && <p className="mt-4 rounded-lg border border-amber-400/20 bg-amber-400/[.06] px-4 py-3 text-xs leading-5 text-amber-100">This API has not reported a layout contract for this screen. V3 controls remain locked until the screen and API report compatible support.</p>}

    </section>
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(340px,.8fr)]">
      <SectionCard title="Legacy news ticker" description="Global and city announcements are delivered according to the existing manifest eligibility rules.">
        <label className="block text-sm font-medium">Announcement<textarea value={text} onChange={event => setText(event.target.value)} maxLength={500} placeholder="Write a short passenger announcement" className={`${fieldClass} min-h-28 py-3`} /></label>
        <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_150px]"><label className="block text-sm font-medium">City targeting<input value={city} onChange={event => setCity(event.target.value)} placeholder="All cities" className={fieldClass} /></label><label className="block text-sm font-medium">Priority<input type="number" value={priority} onChange={event => setPriority(Number(event.target.value) || 0)} className={fieldClass} /></label></div>
        <button type="button" onClick={() => void createNews()} disabled={!text.trim()} className={`${primaryButton} mt-4`}>Publish announcement</button>
        <div className="mt-7 border-t border-white/10 pt-5"><div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-neutral-200">Existing announcements</h3><span className="text-xs text-neutral-500">{news.length} total</span></div>{loading ? <p className="py-6 text-sm text-neutral-500">Loading announcements…</p> : news.length ? <ul className="mt-3 divide-y divide-white/10">{news.map(item => <li className="flex items-start justify-between gap-4 py-4" key={item.id}><div className="min-w-0"><p className="break-words text-sm text-neutral-200">{item.text}</p><p className="mt-1 text-xs text-neutral-500">{item.city || "All cities"} · Priority {item.priority} · {item.active ? "Active" : "Disabled"}</p></div><button type="button" onClick={() => void toggleNews(item)} className="shrink-0 text-xs font-semibold text-[#dfff00] underline underline-offset-4">{item.active ? "Disable" : "Enable"}</button></li>)}</ul> : <p className="py-6 text-sm text-neutral-500">No announcements yet.</p>}</div>
      </SectionCard>
      <SectionCard title="Screen layout" description="Inspect a screen’s current layout contract and update only settings supported by the API.">
        <label className="block text-sm font-medium">Screen<select value={screenId} onChange={event => setScreenId(event.target.value)} className={fieldClass}><option value="">Select a screen</option>{screens.map(screen => <option value={screen.screenId} key={screen.screenId}>{screen.screenName} · {screen.city || "City not set"}</option>)}</select></label>
        {loadingScreen && <p role="status" className="mt-4 text-sm text-neutral-500">Loading screen configuration…</p>}
        {!screenId ? <p className="mt-5 rounded-lg border border-white/10 bg-black/20 p-4 text-sm leading-6 text-neutral-400">Select a screen to inspect its layout and available controls.</p> : <>
          <div className="mt-5 rounded-lg border border-white/10 bg-black/20 p-4"><p className="text-xs text-neutral-500">Current contract</p><p className="mt-1 text-sm font-semibold text-neutral-100">{zone.layoutContractVersion === null ? "Not reported" : `V${zone.layoutContractVersion}`} · {isV3Active ? "saved" : "configuration not yet saved"}</p></div>
          <label className="mt-4 block text-sm font-medium">Display layout<select value={zone.layoutType} onChange={event => { const layoutType = event.target.value as LayoutType; setZone(current => layoutType === "V3_SPONSORED" ? { ...current, layoutType, layoutContractVersion: 3, primaryWidthPercent: 80, adHeightPercent: 85, qrHeightPercent: 50 } : { ...current, layoutType, layoutContractVersion: 1 }); }} className={fieldClass}><option value="V3_SPONSORED">OORO V3 sponsored</option><option value="FOUR_ZONE">Custom four-zone</option><option value="AD_NAV_OFFER">Legacy ad / navigation / offer</option><option value="SPLIT_50_25_25">Split 50/25/25</option><option value="FULLSCREEN_AD">Fullscreen ad</option><option value="FULLSCREEN_SERVICE">Fullscreen service</option><option value="SPECIAL_CAMPAIGN">Special campaign</option></select><span className="mt-1 block text-xs text-neutral-500">The API has not reported this screen’s installed player capability. A missing, expired, or invalid sponsor reference stays blank on the player.</span></label>
          {!isV3 && <div className="mt-4 grid gap-3 sm:grid-cols-2">{([ ["primaryWidthPercent", "Primary area width (%)"], ["adHeightPercent", "Main creative height (%)"], ["qrHeightPercent", "QR area height (%)"], ["newsScrollSpeed", "Legacy ticker speed"] ] as const).map(([key, label]) => <label className="block text-sm font-medium" key={key}>{label}<input type="number" value={zone[key]} onChange={event => setZone(current => ({ ...current, [key]: Number(event.target.value) || 0 }))} className={fieldClass} /></label>)}</div>}
          {isV3 && <><p className="mt-4 rounded-lg border border-[#dfff00]/20 bg-[#dfff00]/[.05] p-4 text-sm leading-6 text-neutral-200">V3 sponsor placement uses a separate reference in the manifest. It does not replace campaign-level sponsored playback or invent creative, campaign, or QR data.</p><SectionCard title="V3 sponsor placement" description="The API lists approved, eligible creatives and revalidates authorization and schedule before manifest delivery."><label className="block text-sm font-medium">Eligible campaign creative<select value={sponsorSelection} onChange={event => setSponsorSelection(event.target.value)} disabled={loadingScreen || savingSponsor} className={fieldClass}><option value="">No sponsor assigned — keep slot blank</option>{sponsorOptions.map(option => <option key={sponsorKey(option)} value={sponsorKey(option)}>{option.campaignName} — {option.creativeName} ({option.type})</option>)}</select></label>{sponsorAuthorization && !currentAuthorizationIsEligible && <p role="status" className="mt-3 text-sm text-amber-200">The saved assignment is no longer eligible and will not be emitted in the manifest.</p>}{!canActivateSponsoredSlot && <p role="status" className="mt-3 text-sm text-amber-200">The API has not reported this screen’s player capability. The authorization can be configured, but this interface cannot confirm the device will render it.</p>}<button type="button" onClick={() => void saveSponsorPlacement()} disabled={loadingScreen || savingSponsor} className={`${primaryButton} mt-4`}>{savingSponsor ? "Saving…" : "Save sponsor placement"}</button></SectionCard></>}
          <button type="button" onClick={() => void saveZone()} className={`${primaryButton} mt-5`}>Save layout</button>

        </>}
      </SectionCard>
    </div>
    {(error || saved) && <p role={error ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${error ? "border-red-400/30 bg-red-500/10 text-red-200" : "border-lime-400/20 bg-lime-400/[.06] text-lime-100"}`}>{error || saved}</p>}
  </div>;
}
