"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CircleAlert, Cloud, Copy, Maximize2, MousePointer2, Redo2, Save, Sparkles, Undo2 } from "lucide-react";
import { keyboardMoveLayoutZoneGeometry, moveLayoutZoneGeometry, pointerDeltaToLayoutUnits, publicationIssueCodes, resizeLayoutZoneGeometry, standardV3Draft, layoutDraftSchema, validateLayoutDraft, type LayoutDraft, type LayoutZone, type WidgetType } from "@/apps/api/src/domain/layout-studio";

import { mboxProfile, profileOptions } from "@/apps/api/src/domain/layout-studio";
import { alignLayoutZoneGeometry, changeLayoutWidgetType, readLayoutResponse, selectLayoutProfile, selectLayoutScreenType } from "@/lib/admin/layout-studio-model";
import { LayoutWidgetPreview } from "./layout-widget-preview";
import { BrandedQrOfferCard } from "@/components/consumer/branded-qr-offer-card";

import { LayoutDeliveryControl } from "./layout-delivery-control";
import { LayoutOverview, type SavedLayout } from "./layout-overview";
import { LayoutThumbnail } from "./layout-thumbnail";

const widgets: Array<{ type: WidgetType; label: string; detail: string }> = [
  { type: "MAIN_AD", label: "Main advertisement", detail: "Server-authorized campaign slot" },
  { type: "SPONSORED_AD", label: "Sponsored advertisement", detail: "Independent sponsor authorization" },
  { type: "IMAGE", label: "Image", detail: "Scheduler populated approved media slot" },
  { type: "VIDEO", label: "Video", detail: "Draft block; needs an approved video and certified decoder" },
  { type: "QR_OFFER", label: "QR / offer", detail: "Scheduled campaign offer; QR shown only when explicitly authorized" },
  { type: "TEXT", label: "Text", detail: "Static text widget" },
  { type: "LOGO", label: "Logo", detail: "Scheduler populated approved media slot" },
  { type: "BACKGROUND_IMAGE", label: "Background image", detail: "Scheduler populated media slot; Custom layering certification pending" },
  { type: "NAVIGATION_MAP", label: "Navigation map", detail: "Fixed runtime widget; configured map provider required" },
  { type: "CLOCK", label: "Digital clock", detail: "Fixed device-time widget" },
  { type: "WEATHER", label: "Weather", detail: "Draft block; weather data provider is not connected" },
  { type: "TICKER", label: "Ticker", detail: "Draft block; animation runtime is not certified" },
];
const alignments = ["left", "center", "right", "top", "middle", "bottom"] as const;
const tool = "min-h-11 min-w-11 rounded-lg border border-neutral-300 bg-white px-3 text-xs disabled:opacity-40";
const field = "w-full min-w-0 rounded-lg border border-neutral-300 bg-white px-2.5 py-2 text-xs disabled:text-neutral-500";
const heading = "text-[10px] font-semibold uppercase tracking-[.15em] text-neutral-500";
const presets = ["65_35", "50_50", "FULLSCREEN", "MAIN_SIDEBAR", "GRID", "CUSTOM_CANVAS"] as const;
const deepCopy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sameGeometry = (a: LayoutZone["geometry"], b: LayoutZone["geometry"]) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const isEditableTarget = (target: EventTarget | null) => target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'));

type ActivePointerGesture = {
  id: string;
  kind: "move" | "resize";
  pointerId: number;
  startX: number;
  startY: number;
  geometry: LayoutZone["geometry"];
  latestGeometry: LayoutZone["geometry"];
  pendingGeometry: LayoutZone["geometry"] | null;
  element: HTMLElement;
  started: boolean;
  beforeDraft: LayoutDraft;
  beforeDirty: boolean;
};

function applyZoneGeometryStyle(element: HTMLElement, geometry: LayoutZone["geometry"]) {
  element.style.left = `${geometry.x * 100}%`;
  element.style.top = `${geometry.y * 100}%`;
  element.style.width = `${geometry.width * 100}%`;
  element.style.height = `${geometry.height * 100}%`;
}

function newZone(type: WidgetType, index: number): LayoutZone {
  const presets: Record<string, { x: number; y: number; width: number; height: number }> = {
    MAIN_AD: { x: .05, y: .05, width: .58, height: .9 }, SPONSORED_AD: { x: .65, y: .72, width: .3, height: .22 },
    QR_OFFER: { x: .67, y: .05, width: .28, height: .28 }, NAVIGATION_MAP: { x: .67, y: .39, width: .28, height: .56 },
    VIDEO: { x: .05, y: .05, width: .58, height: .65 }, IMAGE: { x: .05, y: .05, width: .58, height: .65 },
    TEXT: { x: .12, y: .38, width: .55, height: .2 }, LOGO: { x: .7, y: .08, width: .22, height: .16 },
    BACKGROUND_IMAGE: { x: 0, y: 0, width: 1, height: 1 }, CLOCK: { x: .7, y: .68, width: .22, height: .16 },
    WEATHER: { x: .7, y: .45, width: .22, height: .18 }, TICKER: { x: .05, y: .83, width: .58, height: .1 },
    STATIC_QR: { x: .7, y: .2, width: .2, height: .25 }, EXTERNAL_DESTINATION: { x: .7, y: .2, width: .2, height: .2 },
  };
  return { id: `zone-${Date.now()}-${index}`, type, label: type.replaceAll("_", " "), schemaVersion: 1, geometry: { ...(presets[type] ?? presets.TEXT) }, zIndex: index, fit: "FIT", contentBinding: { kind: "NONE" }, visible: true };
}

function presetDraft(preset: typeof presets[number]): LayoutDraft {
  const base = standardV3Draft();
  base.mode = "CUSTOM"; base.preset = preset; base.profileId = "OORO_PREMIUM"; base.screenType = "PREMIUM_DISPLAY";
  const zone = (id: string, type: WidgetType, label: string, x: number, y: number, width: number, height: number, zIndex: number): LayoutZone => ({ id, type, label, schemaVersion: 1, geometry: { x, y, width, height }, zIndex, fit: "FIT", contentBinding: { kind: "NONE" }, visible: true });
  if (preset === "FULLSCREEN") base.zones = [zone("primary", "IMAGE", "Primary content", 0, 0, 1, 1, 0)];
  else if (preset === "65_35") base.zones = [zone("primary", "MAIN_AD", "Main content", 0, 0, .65, 1, 0), zone("side", "IMAGE", "Sidebar", .65, 0, .35, 1, 1)];
  else if (preset === "50_50") base.zones = [zone("left", "IMAGE", "Left zone", 0, 0, .5, 1, 0), zone("right", "IMAGE", "Right zone", .5, 0, .5, 1, 1)];
  else if (preset === "MAIN_SIDEBAR") base.zones = [zone("main", "MAIN_AD", "Main content", 0, 0, .7, 1, 0), zone("sidebar-top", "TEXT", "Information", .7, 0, .3, .5, 1), zone("sidebar-bottom", "IMAGE", "Secondary content", .7, .5, .3, .5, 2)];
  else if (preset === "GRID") base.zones = [zone("grid-1", "IMAGE", "Zone 1", 0, 0, .5, .5, 0), zone("grid-2", "IMAGE", "Zone 2", .5, 0, .5, .5, 1), zone("grid-3", "TEXT", "Zone 3", 0, .5, .5, .5, 2), zone("grid-4", "CLOCK", "Zone 4", .5, .5, .5, .5, 3)];
  else base.zones = [];
  return base;
}

export function LayoutStudio({ canEdit, canPublish }: { canEdit: boolean; canPublish: boolean }) {
  const [mode, setMode] = useState<"HOME" | "STANDARD" | "CUSTOM">("HOME");
  const [layouts, setLayouts] = useState<SavedLayout[]>([]);
  const [layoutId, setLayoutId] = useState<string | null>(null);
  const [rowVersion, setRowVersion] = useState(1);
  const [workflowState, setWorkflowState] = useState("DRAFT");
  const [versions, setVersions] = useState<SavedLayout["revisions"]>([]);
  const [name, setName] = useState("Untitled OORO layout");
  const [draft, setDraft] = useState<LayoutDraft>(standardV3Draft());
  const [selectedId, setSelectedId] = useState<string | null>("standard-1");
  const [tab, setTab] = useState("Layouts");
  const [message, setMessage] = useState("");
  const [issues, setIssues] = useState<Array<{ code: string; message: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<{ status: "loading" | "ready" | "error"; error: string; live: boolean | null }>({ status: "loading", error: "", live: null });
  const [panel, setPanel] = useState<"library" | "properties" | null>(null);
  const [dirty, setDirty] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [undoStack, setUndoStack] = useState<LayoutDraft[]>([]);
  const [redoStack, setRedoStack] = useState<LayoutDraft[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<ActivePointerGesture | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const selected = draft.zones.find(zone => zone.id === selectedId) ?? null;
  const locked = mode === "STANDARD";
  const publicationIssues = validateLayoutDraft(draft).issues;
  const chosenProfile = profileOptions.find(profile => profile.id === draft.profileId)!;

  const loadLayouts = useCallback(async () => {
    try { const response = await fetch("/api/admin/layout-studio", { cache: "no-store" }); const payload = await readLayoutResponse<{ layouts: SavedLayout[]; liveAssignmentEnabled?: boolean }>(response); if (!Array.isArray(payload.data?.layouts)) throw new Error("Invalid saved-layout catalog response."); setLayouts(payload.data.layouts); setCatalog({ status: "ready", error: "", live: payload.data.liveAssignmentEnabled === true }); }
    catch (error) { setCatalog({ status: "error", error: error instanceof Error ? error.message : "Layout service unavailable.", live: null }); }
  }, []);
  useEffect(() => { void loadLayouts(); }, [loadLayouts]);
  useEffect(() => {
    const guardBeforeUnload = (event: BeforeUnloadEvent) => { if (!dirtyRef.current) return; event.preventDefault(); event.returnValue = ""; };
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    const guardNavigation = (event: Event) => {
      const navEvent = event as Event & { canIntercept?: boolean; destination?: { url?: string } };
      if (!dirtyRef.current || !navEvent.canIntercept || !navEvent.destination?.url) return;
      const destination = new URL(navEvent.destination.url);
      if (destination.origin !== window.location.origin || destination.href === window.location.href) return;
      if (!window.confirm("Discard unsaved layout changes?")) { event.preventDefault(); return; }
      dirtyRef.current = false;
      setDirty(false);
    };
    const guardLinkFallback = (event: MouseEvent) => {
      if (!dirtyRef.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!target || target.target || target.hasAttribute("download")) return;
      const destination = new URL(target.href, window.location.href);
      if (destination.origin !== window.location.origin || destination.href === window.location.href) return;
      if (!window.confirm("Discard unsaved layout changes?")) { event.preventDefault(); event.stopImmediatePropagation(); return; }
      dirtyRef.current = false;
      setDirty(false);
    };
    window.addEventListener("beforeunload", guardBeforeUnload);
    if (navigation) navigation.addEventListener("navigate", guardNavigation);
    else document.addEventListener("click", guardLinkFallback, true);
    return () => {
      window.removeEventListener("beforeunload", guardBeforeUnload);
      if (navigation) navigation.removeEventListener("navigate", guardNavigation);
      else document.removeEventListener("click", guardLinkFallback, true);
    };
  }, []);

  useEffect(() => () => { if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current); }, []);

  function changeDraft(next: LayoutDraft, recordHistory = true) { if (recordHistory) setUndoStack(stack => [...stack.slice(-39), deepCopy(draft)]); setRedoStack([]); setDraft(next); setDirty(true); }
  function chooseMode(next: "STANDARD" | "CUSTOM") {
    if (dirty && !window.confirm("Discard unsaved layout changes?")) return;
    setMode(next); setLayoutId(null); setRowVersion(1); setWorkflowState("DRAFT"); setVersions([]); setIssues([]); setMessage(""); setUndoStack([]); setRedoStack([]); setDirty(false);
    setTab(next === "CUSTOM" ? "Templates" : "Layouts");
    setDraft(next === "STANDARD" ? standardV3Draft() : presetDraft("CUSTOM_CANVAS")); setName(next === "STANDARD" ? "OORO Standard V3" : "Untitled OORO layout"); setSelectedId(next === "STANDARD" ? "standard-1" : null);
  }
  async function duplicateLayout(layout: SavedLayout) {
    setMessage("");
    try { const source = (await readLayoutResponse<SavedLayout>(await fetch(`/api/admin/layout-studio/${layout.id}`, { cache: "no-store" }))).data; await readLayoutResponse(await fetch("/api/admin/layout-studio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `Copy of ${source.name}`.slice(0, 100), contract: source.draftContract }) })); setMessage(`Duplicated ${source.name} as a new draft.`); await loadLayouts(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Duplicate failed."); }
  }
  async function archiveSaved(layout: SavedLayout) {
    if (!window.confirm(`Archive ${layout.name}? Published revisions are kept.`)) return;
    setMessage("");
    try { await readLayoutResponse(await fetch(`/api/admin/layout-studio/${layout.id}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRowVersion: layout.rowVersion }) })); setMessage("Layout archived; no screen assignments were changed."); await loadLayouts(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Archive failed."); }
  }
  async function openLayout(layout: SavedLayout, keepMessage = false) {
    if (dirty && !window.confirm("Discard unsaved layout changes?")) return;
    try { const response = await fetch(`/api/admin/layout-studio/${layout.id}`, { cache: "no-store" }); const payload = await readLayoutResponse<SavedLayout>(response); const full = payload.data as SavedLayout; layoutDraftSchema.parse(full.draftContract); setVersions(full.revisions ?? []); setLayoutId(full.id); setName(full.name); setRowVersion(full.rowVersion); setWorkflowState(full.state); setDraft(deepCopy(full.draftContract)); setMode(full.mode === "STANDARD" ? "STANDARD" : "CUSTOM"); setSelectedId(full.draftContract.zones[0]?.id ?? null); setDirty(false); setIssues([]); setUndoStack([]); setRedoStack([]); if (!keepMessage) setMessage(""); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load layout."); }
  }
  async function save() {
    if (!canEdit || mode === "HOME") return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(layoutId ? `/api/admin/layout-studio/${layoutId}/draft` : "/api/admin/layout-studio", { method: layoutId ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(layoutId ? { expectedRowVersion: rowVersion, name, contract: draft } : { name, contract: draft }) });
      const payload = await readLayoutResponse<SavedLayout>(response);
      const saved = payload.data as SavedLayout; setLayoutId(saved.id); setRowVersion(saved.rowVersion); setWorkflowState(saved.state); setDirty(false); setIssues([]); setMessage("Draft saved securely."); await loadLayouts();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Draft save failed."); }
    finally { setBusy(false); }
  }
  async function validate() {
    if (!layoutId) { setIssues([{ code: "SAVE_FIRST", message: "Save this draft before server validation." }]); return; }
    setBusy(true); try { const response = await fetch(`/api/admin/layout-studio/${layoutId}/validate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRowVersion: rowVersion }) }); const payload = await readLayoutResponse<{ issues: Array<{ code: string; message: string }>; valid: boolean; rowVersion: number; state: string }>(response); const reportedIssues = (payload.data.issues ?? []) as Array<{ code: string; message: string }>; const layoutIssues = reportedIssues.filter(issue => issue.code !== "CAPABILITY_PROFILE_UNVERIFIED"); const needsCertification = reportedIssues.some(issue => issue.code === "CAPABILITY_PROFILE_UNVERIFIED"); setIssues(reportedIssues); if (payload.data.valid) { setRowVersion(payload.data.rowVersion); setWorkflowState(payload.data.state); } setMessage(needsCertification ? (layoutIssues.length ? "Fix the listed layout issues. Publishing also requires device capability certification." : `Draft geometry checked. ${draft.profileId} is not certified for publication; you can save and edit this layout, but cannot publish it to screens.`) : payload.data.valid ? "Layout validated. Media authorization remains separate." : "Resolve the listed validation issues."); } catch (error) { setMessage(error instanceof Error ? error.message : "Validation failed."); } finally { setBusy(false); }
  }
  async function publish() {
    if (!canPublish || publicationIssues.length > 0 || !layoutId || dirty || issues.length || workflowState !== "VALIDATED") { setMessage("Save and validate this draft before Super Admin publication."); return; }
    if (!window.confirm("Approve and publish an immutable layout revision? This will not assign it to any screen.")) return;
    setBusy(true); try { const response = await fetch(`/api/admin/layout-studio/${layoutId}/publish`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRowVersion: rowVersion }) }); const payload = await readLayoutResponse<{ revision: number }>(response); setMessage(`Published immutable revision ${payload.data.revision}. No screens were changed.`); setWorkflowState("PUBLISHED"); setRowVersion(rowVersion + 1); await loadLayouts(); await openLayout({ id: layoutId } as SavedLayout, true); } catch (error) { setMessage(error instanceof Error ? error.message : "Publish failed."); } finally { setBusy(false); }
  }
  async function restoreVersion(revisionId: string) {
    if (!canPublish || !layoutId || dirty || !window.confirm("Restore this immutable version as a new draft? No screen assignment will change.")) return;
    setBusy(true); try { const response = await fetch(`/api/admin/layout-studio/${layoutId}/rollback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRowVersion: rowVersion, revisionId }) }); const payload = await readLayoutResponse<SavedLayout>(response); const restored = payload.data as SavedLayout; setRowVersion(restored.rowVersion); setWorkflowState("DRAFT"); setDraft(deepCopy(restored.draftContract)); setSelectedId(restored.draftContract.zones[0]?.id ?? null); setDirty(false); setIssues([]); setMessage("Restored as a new draft. Existing published revisions remain unchanged."); await openLayout({ ...restored, revisions: versions }, true); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Restore failed."); } finally { setBusy(false); }
  }
  async function archiveLayout() {
    if (!canPublish || !layoutId || dirty || !window.confirm("Archive this layout? Existing assignments, if any, must be revoked first.")) return;
    setBusy(true); try { const response = await fetch(`/api/admin/layout-studio/${layoutId}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRowVersion: rowVersion }) }); const payload = await readLayoutResponse<{ rowVersion: number }>(response); setWorkflowState("ARCHIVED"); setRowVersion(payload.data.rowVersion); setMessage("Layout archived; no screen assignments were changed."); await loadLayouts(); } catch (error) { setMessage(error instanceof Error ? error.message : "Archive failed."); } finally { setBusy(false); }
  }
  function addWidget(type: WidgetType) { if (locked || !canEdit || draft.zones.length >= 24) return; const zone = changeLayoutWidgetType(newZone(type, draft.zones.length), type); changeDraft({ ...draft, zones: [...draft.zones, zone] }); setSelectedId(zone.id); const item = widgets.find(widget => widget.type === type); setMessage(`${item?.label ?? type} block added. Scheduler supplies eligible creative content; runtime widgets use their configured provider. Device rendering and publication still require a certified runtime.`); }
  function beginDrag(event: React.PointerEvent, zone: LayoutZone, kind: "move" | "resize") {
    if (locked || !canEdit || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault(); event.stopPropagation(); setSelectedId(zone.id);
    const zoneElement = (event.currentTarget as HTMLElement).closest<HTMLElement>("[data-layout-zone]");
    if (!zoneElement) return;
    zoneElement.focus({ preventScroll: true });
    dragRef.current = { id: zone.id, kind, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, geometry: { ...zone.geometry }, latestGeometry: { ...zone.geometry }, pendingGeometry: null, element: zoneElement, started: false, beforeDraft: deepCopy(draft), beforeDirty: dirtyRef.current };
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); } catch { /* The gesture can still proceed through bubbled stage events. */ }
  }
  function applyPendingPointerGeometry() {
    const drag = dragRef.current;
    if (!drag?.pendingGeometry) return;
    const geometry = drag.pendingGeometry;
    drag.pendingGeometry = null;
    applyZoneGeometryStyle(drag.element, geometry);
  }
  function movePointer(event: React.PointerEvent) {
    const drag = dragRef.current; const rect = stageRef.current?.getBoundingClientRect();
    if (!drag || event.pointerId !== drag.pointerId || !rect) return;
    if (!drag.started && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3) return;
    drag.started = true;
    const delta = pointerDeltaToLayoutUnits(event.clientX - drag.startX, event.clientY - drag.startY, rect.width, rect.height);
    const geometry = drag.kind === "move" ? moveLayoutZoneGeometry(drag.geometry, delta.x, delta.y) : resizeLayoutZoneGeometry(drag.geometry, delta.x, delta.y);
    drag.latestGeometry = geometry; drag.pendingGeometry = geometry;
    if (dragFrameRef.current === null) dragFrameRef.current = window.requestAnimationFrame(() => { dragFrameRef.current = null; applyPendingPointerGeometry(); });
  }
  function endPointer(event: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (dragFrameRef.current !== null) { window.cancelAnimationFrame(dragFrameRef.current); dragFrameRef.current = null; }
    applyPendingPointerGeometry();
    if (!sameGeometry(drag.geometry, drag.latestGeometry)) {
      setUndoStack(stack => [...stack.slice(-39), drag.beforeDraft]); setRedoStack([]);
      setDraft(previous => ({ ...previous, zones: previous.zones.map(zone => zone.id === drag.id ? { ...zone, geometry: drag.latestGeometry } : zone) }));
      setDirty(true);
    }
    dragRef.current = null;
  }
  function cancelPointer() {
    const drag = dragRef.current;
    if (!drag) return;
    if (dragFrameRef.current !== null) { window.cancelAnimationFrame(dragFrameRef.current); dragFrameRef.current = null; }
    dragRef.current = null; applyZoneGeometryStyle(drag.element, drag.geometry); setDirty(drag.beforeDirty);
  }
  const undo = useCallback(() => { const previous = undoStack.at(-1); if (!previous) return; setRedoStack(stack => [...stack, deepCopy(draft)]); setDraft(previous); setUndoStack(stack => stack.slice(0, -1)); setDirty(true); }, [undoStack, draft]);
  const redo = useCallback(() => { const next = redoStack.at(-1); if (!next) return; setUndoStack(stack => [...stack, deepCopy(draft)]); setDraft(next); setRedoStack(stack => stack.slice(0, -1)); setDirty(true); }, [redoStack, draft]);

  useEffect(() => {
    if (mode !== "CUSTOM" || !canEdit) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (event.key === "Escape") {
        if (dragRef.current) { event.preventDefault(); cancelPointer(); }
        else if (selectedId) { event.preventDefault(); setSelectedId(null); }
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
      else if (key === "y") { event.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, canEdit, undoStack, redoStack, draft, selectedId, undo, redo]);

  function handleZoneKeyDown(event: React.KeyboardEvent, zone: LayoutZone) {
    if (locked || !canEdit || selectedId !== zone.id || isEditableTarget(event.target)) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      changeDraft({ ...draft, zones: draft.zones.filter(item => item.id !== zone.id) }, !event.repeat);
      setSelectedId(null);
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const geometry = keyboardMoveLayoutZoneGeometry(zone.geometry, event.key as "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight", event.shiftKey);
    if (sameGeometry(zone.geometry, geometry)) return;
    changeDraft({ ...draft, zones: draft.zones.map(item => item.id === zone.id ? { ...item, geometry } : item) }, !event.repeat);
  }

  if (mode === "HOME") return <LayoutOverview layouts={layouts} status={catalog.status} error={catalog.error} liveEnabled={catalog.live} canEdit={canEdit} canPublish={canPublish} customSample={presetDraft("GRID")} message={message} onRetry={() => { setCatalog({ status: "loading", error: "", live: null }); void loadLayouts(); }} onCreate={chooseMode} onOpen={layout => void openLayout(layout)} onDuplicate={layout => void duplicateLayout(layout)} onArchive={layout => void archiveSaved(layout)}/>;

  const ratio = draft.target.width / draft.target.height;
  const geometryIssues = locked ? [] : publicationIssues.filter(issue => !publicationIssueCodes.has(issue.code));
  const setZone = (id: string, change: (zone: LayoutZone) => LayoutZone) => changeDraft({ ...draft, zones: draft.zones.map(zone => zone.id === id ? change(zone) : zone) });
  const panelToggle = (id: "library" | "properties", label: string) => <button type="button" aria-expanded={panel === id} onClick={() => setPanel(value => value === id ? null : id)} className="min-h-11 w-full px-4 text-left text-sm font-medium min-[1200px]:hidden">{label} {panel === id ? "▴" : "▾"}</button>;
  const panelBody = (id: "library" | "properties") => `${panel === id ? "block" : "hidden"} min-[1200px]:block min-[1200px]:max-h-[calc(100dvh-200px)] min-[1200px]:overflow-y-auto`;

  return <main className="admin-studio flex min-w-0 flex-col">
    <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 p-3">
      <div className="flex min-w-0 flex-[1_1_240px] items-center gap-2">
        <button type="button" aria-label="Back to Layout Studio" onClick={() => { if (!dirty || window.confirm("Discard unsaved changes?")) { setMode("HOME"); setDirty(false); setMessage(""); void loadLayouts(); } }} className={tool}><ArrowLeft size={17} className="mx-auto"/></button>
        <div className="min-w-0 flex-1"><input aria-label="Layout name" disabled={!canEdit || workflowState === "ARCHIVED"} value={name} onChange={event => { setName(event.target.value); setDirty(true); }} className="w-full min-w-0 text-sm font-semibold"/><p className="mt-1 truncate text-[11px] text-neutral-500">{mode === "STANDARD" ? "OORO Standard" : "OORO Custom"} · {draft.target.width}×{draft.target.height} · {workflowState.toLowerCase()}</p></div>
      </div>
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Undo" disabled={!undoStack.length || locked} onClick={undo} className={tool}><Undo2 size={16} className="mx-auto"/></button>
        <button type="button" aria-label="Redo" disabled={!redoStack.length || locked} onClick={redo} className={tool}><Redo2 size={16} className="mx-auto"/></button>
        <button type="button" aria-label="Zoom out" disabled={zoom <= .55} onClick={() => setZoom(value => Math.max(.5, value - .1))} className={tool}>−</button>
        <button type="button" aria-label="Reset zoom" onClick={() => setZoom(1)} className={tool}>{Math.round(zoom * 100)}%</button>
        <button type="button" aria-label="Zoom in" disabled={zoom >= 1.95} onClick={() => setZoom(value => Math.min(2, value + .1))} className={tool}>+</button>
      </div>
      <span role="status" className={`flex items-center gap-1.5 text-xs ${dirty ? "text-amber-800" : "text-neutral-500"}`}><Cloud size={14}/>{dirty ? "Unsaved changes" : layoutId ? "All changes saved" : "Not saved yet"}</span>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!canEdit || busy || workflowState === "ARCHIVED"} onClick={() => void save()} className="flex min-h-11 items-center gap-2 rounded-lg bg-[#dfff00] px-4 text-xs font-semibold text-black disabled:opacity-40"><Save size={14}/>{busy ? "Working…" : "Save draft"}</button>
        <button type="button" disabled={!canEdit || !layoutId || dirty || busy || workflowState === "ARCHIVED"} title={!layoutId || dirty ? "Save the draft first" : undefined} onClick={() => void validate()} className={tool}>{mode === "CUSTOM" ? "Check draft" : "Validate"}</button>
        <button type="button" disabled={!canPublish || publicationIssues.length > 0 || !layoutId || dirty || busy || workflowState !== "VALIDATED"} onClick={() => void publish()} title={mode === "CUSTOM" ? "Custom layout publishing requires certified runtime capabilities and resource budgets" : canPublish ? "Save and validate, then publish an immutable revision" : "Only Super Admin can publish"} className={tool}>Publish</button>
      </div>
    </div>
    {mode === "CUSTOM" && <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs leading-5 text-amber-900">Custom layouts are <strong>draft only</strong> until the device profile is certified for rendering, resource usage and playback. “Check draft” reviews geometry and widget types; it cannot certify a device or enable publishing.</p>}
    {(message || issues.length > 0) && <div aria-live="polite" className="border-b border-neutral-200 px-4 py-2 text-xs"><p data-testid="layout-studio-message" className={issues.length ? "text-amber-800" : "text-neutral-700"}>{message}</p>{issues.map(issue => <p key={`${issue.code}-${issue.message}`} className="mt-1 break-words text-amber-800">{issue.code}: {issue.message}</p>)}</div>}
    <div className="grid min-w-0 grid-cols-1 min-[1200px]:grid-cols-[218px_minmax(0,1fr)_270px]">
      <aside className="border-t border-neutral-200 min-[1200px]:border-r min-[1200px]:border-t-0">{panelToggle("library", "Library")}<div className={panelBody("library")}>
        <div className="flex flex-wrap gap-1 p-3">{["Layouts", "Widgets", "Backgrounds", "Templates"].map(item => <button type="button" key={item} aria-pressed={tab === item} onClick={() => setTab(item)} className={`min-h-11 rounded-lg border px-3 text-xs ${tab === item ? "border-neutral-900 font-semibold" : "border-neutral-200"}`}>{item}</button>)}</div>
        <div className="space-y-2 px-3 pb-3">
          {tab === "Widgets" ? <><p className="text-[11px] leading-4 text-neutral-500">Blocks add a slot only. Scheduler supplies approved content at playback.</p>{widgets.map(widget => <button type="button" aria-label={`Add ${widget.label} widget`} disabled={locked || !canEdit || draft.zones.length >= 24} title={draft.zones.length >= 24 ? "A layout can contain at most 24 zones." : widget.detail} key={widget.type} onClick={() => addWidget(widget.type)} className="flex w-full items-center gap-2 rounded-lg border border-neutral-200 p-2 text-left disabled:opacity-40"><LayoutThumbnail draft={{ target: draft.target, zones: [newZone(widget.type, 0)] }} className="w-14 shrink-0"/><span className="min-w-0"><span className="block text-xs font-medium">{widget.label}</span><span className="block text-[10px] leading-4 text-neutral-500">{widget.detail}</span></span></button>)}</>
          : tab === "Templates" ? presets.map(preset => <button type="button" key={preset} disabled={locked || !canEdit} onClick={() => { const next = selectLayoutProfile(presetDraft(preset), draft.profileId); changeDraft(next); setSelectedId(next.zones[0]?.id ?? null); }} className="flex w-full items-center gap-3 rounded-lg border border-neutral-200 p-2 text-left text-xs disabled:opacity-40"><LayoutThumbnail draft={presetDraft(preset)} className="w-20 shrink-0"/>{preset.replaceAll("_", " ")}</button>)
          : tab === "Backgrounds" ? <><LayoutThumbnail draft={{ target: draft.target, zones: [newZone("BACKGROUND_IMAGE", 0)] }}/><p className="text-xs leading-5 text-neutral-500">Scheduler selects eligible background media; the layout stores only the zone.</p><button type="button" disabled={locked || !canEdit} onClick={() => addWidget("BACKGROUND_IMAGE")} className={tool}>Add background image slot</button></>
          : layouts.length ? layouts.map(layout => <button type="button" key={layout.id} onClick={() => void openLayout(layout)} className="flex w-full items-center gap-3 rounded-lg border border-neutral-200 p-2 text-left text-xs"><LayoutThumbnail draft={layout.draftContract} className="w-20 shrink-0"/><span className="min-w-0 break-words">{layout.name}</span></button>) : <p className="text-xs text-neutral-500">{catalog.status === "error" ? catalog.error : "No saved layouts yet."}</p>}
        </div>
      </div></aside>
      <section className="admin-canvas-workspace order-first flex min-w-0 flex-col p-3 min-[1200px]:order-none">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500"><span className="flex items-center gap-2"><MousePointer2 size={13}/>{locked ? "Locked Standard geometry" : "Snap 1% · arrows 0.5%, Shift+arrows 2%"}</span><span>Preview only · no impressions or proof events</span></div>
        <div className="flex overflow-auto rounded-xl border border-neutral-200 p-2"><div ref={stageRef} onPointerMove={movePointer} onPointerUp={endPointer} onPointerCancel={cancelPointer} data-testid="layout-canvas" className="admin-preview-surface relative m-auto shrink-0 overflow-hidden border border-black/30 bg-[#090b0a]" style={{ aspectRatio: `${draft.target.width} / ${draft.target.height}`, width: `calc(min(100%, max(240px, (100dvh - 340px) * ${ratio})) * ${zoom})` }}>
        {mode === "STANDARD" ? <><div data-testid="standard-main-zone" className="absolute border-r border-white/40 bg-[#20251e]" style={{ left: "0%", top: "0%", width: "80%", height: "85%" }}><span className="absolute inset-0 grid place-items-center text-[clamp(10px,1.3vw,15px)] font-semibold tracking-wide text-neutral-300">MAIN AD · 1024 × 612</span></div><div data-testid="standard-sponsor-zone" className="absolute border-r border-t border-white/40 bg-[#30352b]" style={{ left: 0, top: "85%", width: "80%", height: "15%" }}><span className="grid h-full place-items-center text-[clamp(8px,1vw,12px)] text-neutral-300">SPONSORED · 1024 × 108</span></div><div data-testid="standard-qr-zone" className="absolute overflow-hidden border-b border-white/30 bg-[#1b201c]" style={{ left: "80%", top: 0, width: "20%", height: "50%" }}><svg viewBox="0 0 256 360" className="h-full w-full"><foreignObject width="256" height="360"><BrandedQrOfferCard offer={{}} previewOnly className="h-full rounded-none border-0"/></foreignObject></svg></div><div data-testid="standard-navigation-zone" className="absolute grid place-items-center bg-[#151a18] text-center text-[clamp(8px,1vw,12px)] text-neutral-400" style={{ left: "80%", top: "50%", width: "20%", height: "50%" }}>MAP · fixed runtime widget<br/>256 × 360</div><div className="pointer-events-none absolute inset-0 border border-[#dfff00]/20"/></> : draft.zones.filter(zone => zone.visible).map(zone => <div key={zone.id} data-layout-zone data-zone-id={zone.id} role="group" tabIndex={canEdit ? 0 : -1} aria-label={`${zone.label} layout zone controls`} aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Delete Escape" aria-disabled={locked || !canEdit} onPointerDown={event => beginDrag(event, zone, "move")} onFocus={() => setSelectedId(zone.id)} onKeyDown={event => handleZoneKeyDown(event, zone)} className={`absolute touch-none select-none overflow-hidden border text-[clamp(8px,1vw,13px)] font-medium outline-none ${selectedId === zone.id ? "border-[#dfff00] bg-[#a6bf19]/20 text-white ring-1 ring-[#dfff00]/60" : "border-white/35 bg-white/[.06] text-neutral-300 hover:border-white/70"}`} style={{ left: `${zone.geometry.x * 100}%`, top: `${zone.geometry.y * 100}%`, width: `${zone.geometry.width * 100}%`, height: `${zone.geometry.height * 100}%`, zIndex: zone.zIndex + 1 }}><LayoutWidgetPreview zone={zone}/>{selectedId === zone.id && <button type="button" aria-label={`Resize ${zone.label}`} aria-disabled={locked || !canEdit} disabled={locked || !canEdit} onPointerDown={event => beginDrag(event, zone, "resize")} className="absolute bottom-0 right-0 h-8 w-8 cursor-nwse-resize border-l border-t border-[#dfff00] bg-black/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#dfff00]"><Maximize2 size={9}/></button>}</div>)}
        {!locked && !draft.zones.length && <p className="absolute inset-0 grid place-items-center p-3 text-center text-xs text-neutral-300">Empty canvas. Add a widget or choose a template from the library.</p>}
        </div></div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span data-testid="selected-screen-profile" className="min-w-0 flex-1 basis-48 text-[11px] text-neutral-500">{chosenProfile.label} · {draft.screenType ?? chosenProfile.screenType}{draft.capabilityProfileVersion ? ` · profile revision ${draft.capabilityProfileVersion}` : ""}</span>
          <select aria-label="Screen type" disabled={locked || !canEdit} value={draft.screenType ?? chosenProfile.screenType} onChange={event => changeDraft(selectLayoutScreenType(draft, event.target.value as NonNullable<LayoutDraft["screenType"]>))} className="text-xs"><option value="AUTO_SCREEN">Auto screen</option><option value="PREMIUM_DISPLAY">Premium display</option><option value="RETAIL_EVENT">Retail / event</option></select>
          <select aria-label="Target device profile" disabled={locked || !canEdit} value={draft.profileId} onChange={event => changeDraft(selectLayoutProfile(draft, event.target.value as LayoutDraft["profileId"]))} className="min-w-0 text-xs">{profileOptions.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}</select>
        </div>
      </section>
      <aside className="border-t border-neutral-200 min-[1200px]:border-l min-[1200px]:border-t-0">{panelToggle("properties", "Properties")}<div className={panelBody("properties")}><div className="space-y-4 p-3">
        <h2 className={`${heading} hidden min-[1200px]:block`}>Properties</h2>
        {selected ? <div className="space-y-3">
          <label className="block"><span className={heading}>Selected zone</span><input aria-label="Selected zone name" disabled={locked || !canEdit} value={selected.label} onChange={event => setZone(selected.id, zone => ({ ...zone, label: event.target.value }))} className={field}/></label>
          <div className="grid grid-cols-2 gap-2">{(["x", "y", "width", "height"] as const).map(key => <label key={key} className={heading}>{key}<input type="number" min={0} max={1} step={.01} disabled={locked || !canEdit} value={Number(selected.geometry[key].toFixed(3))} onChange={event => setZone(selected.id, zone => ({ ...zone, geometry: { ...zone.geometry, [key]: Number(event.target.value) } }))} className={field}/></label>)}</div>
          <div><p className={heading}>Align on screen</p><div className="mt-1 grid grid-cols-3 gap-1">{alignments.map(to => <button type="button" key={to} aria-label={`Align ${to}`} disabled={locked || !canEdit} onClick={() => setZone(selected.id, zone => ({ ...zone, geometry: alignLayoutZoneGeometry(zone.geometry, to) }))} className={`${tool} capitalize`}>{to}</button>)}</div></div>
          <label className="block"><span className={heading}>Widget type</span><select aria-label="Widget type" disabled={locked || !canEdit} value={selected.type} onChange={event => setZone(selected.id, zone => changeLayoutWidgetType(zone, event.target.value as WidgetType))} className={field}><option value={selected.type}>{selected.type.replaceAll("_", " ")}</option>{widgets.filter(widget => widget.type !== selected.type).map(widget => <option key={widget.type} value={widget.type}>{widget.label}</option>)}</select></label>
          <label className="block"><span className={heading}>Media fitting</span><select aria-label="Media fitting" disabled={locked || !canEdit} value={selected.fit} onChange={event => setZone(selected.id, zone => ({ ...zone, fit: event.target.value as LayoutZone["fit"] }))} className={field}><option value="FIT">FIT · contain</option><option value="CENTER_CROP">Center crop · explicit</option></select></label>
          <p className="text-[11px] leading-4 text-neutral-500">{selected.type === "QR_OFFER" ? "QR content comes from the eligible scheduled campaign’s authorized offer metadata." : ["MAIN_AD", "SPONSORED_AD", "IMAGE", "LOGO", "VIDEO", "BACKGROUND_IMAGE"].includes(selected.type) ? "Scheduler assigns approved, eligible creatives and ordering. This layout cannot pin a creative ID." : "This widget uses its runtime or configured provider, not a campaign creative binding."}</p>
          <p className="flex items-center gap-2 text-[11px] text-neutral-500"><Sparkles size={12}/>{["VIDEO", "NAVIGATION_MAP", "WEATHER", "BACKGROUND_IMAGE"].includes(selected.type) ? "Elevated resource use, capability gated" : "Lightweight static rendering"}</p>
        </div> : <p className="py-4 text-center text-xs text-neutral-500"><Copy size={18} className="mx-auto mb-2"/>Select a zone to inspect its properties.</p>}
        <div className="border-t border-neutral-200 pt-3 text-xs leading-5">
          <h3 className={heading}>Compatibility</h3>
          {geometryIssues.map(issue => <p key={`${issue.code}-${issue.zoneId}-${issue.message}`} className="mt-1 text-red-800">{issue.message}</p>)}
          {selected && !locked && <p className="mt-2 text-amber-800">{mboxProfile.widgets[selected.type].reason}</p>}
          <p className="mt-2 text-neutral-500">{mode === "CUSTOM" ? "This hardware profile is not certified for the custom renderer. Draft and preview are available; publication waits for measured capability limits." : "OORO Standard V3 uses the existing native geometry. Per-screen status is shown under Screen synchronization after publishing."}</p>
          <p className="mt-2 flex items-start gap-2 text-amber-800"><CircleAlert size={13} className="mt-1 shrink-0"/>Preview widgets never create campaign impressions or proof events.</p>
        </div>
        {versions?.length ? <div className="border-t border-neutral-200 pt-3"><h3 className={heading}>Published versions</h3><div className="mt-2 space-y-2">{versions.map(version => <div key={version.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 text-xs">Revision {version.revision}<span className="block text-[10px] text-neutral-500">{new Date(version.publishedAt).toLocaleString()}</span></span><button type="button" disabled={!canPublish || dirty || busy || workflowState === "ARCHIVED"} onClick={() => void restoreVersion(version.id)} className={tool}>Restore draft</button></div>)}</div></div> : null}
        {canPublish && layoutId && workflowState !== "ARCHIVED" ? <button type="button" disabled={dirty || busy} onClick={() => void archiveLayout()} className="min-h-11 w-full rounded-lg border border-red-200 px-3 text-xs text-red-800 disabled:opacity-40">Archive layout</button> : null}
      </div></div></aside>
    </div>
    {layoutId && versions?.length ? <LayoutDeliveryControl layoutId={layoutId} versions={versions} canPublish={canPublish}/>
      : mode === "STANDARD" && <p className="border-t border-neutral-200 p-4 text-xs text-neutral-500">To put this layout on screens: Save draft, Validate, then Publish (Super Admin). Screen selection and device acknowledgements appear here.</p>}
  </main>;
}
