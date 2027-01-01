"use client";

import { concepts, paint } from "../themes/art";

import {Print} from "../themes/playground";
import cabin from "../marketing/landing/media/passenger-display.webp";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { GraphicsBoundary } from "./graphics-boundary";
import { ArtworkInput } from "./artwork-input";
import { configurationBrief, initialPlacements, inquiryUrl, paints, placementLabels, placements, type Artwork, type Finish, type Lighting, type Placement, type VehicleKind, type View } from "./studio-config";
import { supportsWebGL, useViewportActivity } from "./use-viewport-activity";
import type { Capture, CaptureResult } from "./studio-scene";
import { studioExportEdges, type StudioExportResolution } from "./studio-export";
import { emptyVehicleAssets, type VehicleAssets } from "./vehicle-contract";

const Scene = dynamic(() => import("./studio-scene"), { ssr: false });
type Pin = { zone: Placement; x: number; y: number; visible: boolean };
export function StudioClient({ assets = emptyVehicleAssets }: { assets?: VehicleAssets }) {
  const [vehicle, setVehicle] = useState<VehicleKind>("auto");
  const [color, setColor] = useState<string>(paints[0].color);
  const [finish, setFinish] = useState<Finish>("satin");
  const [lighting, setLighting] = useState<Lighting>("night");
  const [zone, setZone] = useState<Placement>("screen");
  const [zones, setZones] = useState(initialPlacements);
  const [view, setView] = useState<View>("overview");
  const [loaded, setLoaded] = useState(false), [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [transparent, setTransparent] = useState(false), [capturing, setCapturing] = useState(false);
  const [exportResolution, setExportResolution] = useState<StudioExportResolution>("high");
  const [pins, setPins] = useState<Pin[]>([]);
  const [models, setModels] = useState<Partial<Record<VehicleKind, { url: string; name: string }>>>({});
  const [modelState, setModelState] = useState<"ready" | "fallback" | "failed">("fallback");
  const { host, active, reduced } = useViewportActivity();
  const capture = useRef<Capture | null>(null);
  const ownedUrls = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const urls = ownedUrls.current;
    return () => { mounted.current = false; urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); };
  }, []);
  const onCapture = useCallback((fn: Capture | null) => { capture.current = fn; }, []);
  const onReady = useCallback(() => setReady(true), []);
  const select = useCallback((key: Placement) => { setZone(key); setView(key); }, []);
  const reportError = useCallback((message: string) => { setError(message); }, []);
  const unavailable = useCallback(() => { setLoaded(false); setReady(false); setModelState("fallback"); setPins([]); }, []);
  const fatal = useCallback((message: string) => { setError(message); unavailable(); }, [unavailable]);
  function enable() {
    setError("");
    if (!supportsWebGL()) { setError("WebGL is unavailable on this device. Use the placement controls and export a brief below."); return; }
    setLoaded(true);
  }
  function assign(asset: Artwork | null) {
    if (asset?.url.startsWith("blob:")) ownedUrls.current.add(asset.url);
    const old = zones[zone].artwork;
    setZones(current => ({ ...current, [zone]: { ...current[zone], artwork: asset, enabled: true } }));
    if (old?.url.startsWith("blob:")) { ownedUrls.current.delete(old.url); URL.revokeObjectURL(old.url); }
    if (asset?.kind === "video") setPlaying(!reduced);
  }
  async function importModel(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".glb") || file.size > 25 * 1024 * 1024) { setError("Choose a self-contained vehicle GLB smaller than 25 MB."); return; }
    const header = new DataView(await file.slice(0, 12).arrayBuffer());
    if (!mounted.current) return;
    if (header.byteLength < 12 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== file.size) { setError("This file is not a valid binary glTF 2.0 model."); return; }
    const url = URL.createObjectURL(file); ownedUrls.current.add(url);
    const old = models[vehicle];
    if (old) { ownedUrls.current.delete(old.url); URL.revokeObjectURL(old.url); }
    setModels(current => ({ ...current, [vehicle]: { url, name: file.name.slice(0, 160) } })); setView("overview"); setError("");
  }
  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function snapshot() {
    if (!capture.current) return;
    setCapturing(true); setError(""); setNotice("");
    try {
      const result: CaptureResult = await capture.current({ transparent, resolution: exportResolution });
      const resolutionNotice = result.limited
        ? ` Selected ${studioExportEdges[exportResolution]} px; exported at ${result.width} × ${result.height} px${result.fallbackUsed ? " after retrying at Standard because the selected resolution could not be completed" : " because device graphics or the pixel budget limit the output"}.`
        : ` Exported at ${result.width} × ${result.height} px.`;
      setNotice(`PNG export ready.${resolutionNotice} This is a configuration concept, not a confirmed vehicle assignment.`);
      // Yield so React can paint the completion state, but do not depend on
      // requestAnimationFrame: browsers may suspend it in a background tab.
      await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      download(result.blob, `ooro-${vehicle}-concept.png`);
    }
    catch { setError("Snapshot failed. Your selections are preserved; download the brief instead."); }
    finally { setCapturing(false); }
  }
  const chosen = zones[zone];

  const [example,setExample]=useState(0);
  const [closeUp,zoom]=useState(false);
  function sample(index:number){
    setExample(index);
    try{sessionStorage.setItem("ooro-example",String(index))}catch{}
    const canvas=document.createElement("canvas");
    canvas.width=1024;canvas.height=576;
    paint(canvas,{index,offer:false,fill:false,place:""});
    assign({url:canvas.toDataURL("image/png"),kind:"image",name:concepts[index][1]});
  }
  useEffect(()=>{
    let index=0;
    try{index=Number(sessionStorage.getItem("ooro-example"))}catch{}
    if(concepts[index])sample(index)
  },[]);

  const artwork=zones.screen.artwork;
  const cabinPreview=!loaded && vehicle==="auto" && view==="screen";
  const modelUrl = models[vehicle]?.url ?? assets.models[vehicle] ?? undefined;
  const previewReady = ready && loaded && (!modelUrl || modelState === "ready" || modelState === "failed");
  return <div className="studio-workspace" data-testid="vehicle-studio">
    <div className="studio-stage-column">
      <div className="studio-sticky-stage">
      <div className="studio-toolbar"><div className="studio-segment" aria-label="Vehicle type">{(["auto", "cab"] as const).map(key => <button key={key} aria-pressed={vehicle === key} onClick={() => { if (key !== vehicle) setModelState("fallback"); setVehicle(key); setView("overview"); if (key === "cab" && color === paints[0].color) setColor(paints[1].color); if (key === "auto" && color === paints[1].color) setColor(paints[0].color); }}> {key === "auto" ? "Auto-rickshaw" : "City cab"}</button>)}</div>{!loaded ? <button className="studio-primary open-model" onClick={enable} aria-label="Open interactive 3D">Open 3D ↗</button> : <button className="open-model" onClick={unavailable}>Exit 3D</button>}</div>
      <div className="studio-stage-frame">
      <div className="studio-viewport" ref={host} data-state={previewReady ? "ready" : "fallback"} data-model-state={loaded ? modelState : "fallback"}>
        {cabinPreview && <div className={"ride-static "+(closeUp?"inspection ":"")+lighting} style={{backgroundImage:"url("+cabin.src+")"}}>
        {artwork?.kind==="video"?<video muted playsInline controls src={artwork.url} ref={node=>{if(node){if(playing)void node.play().catch(()=>{});else node.pause()}}}/>:artwork?<Image unoptimized width={1024} height={576} src={artwork.url} alt={artwork.name}/>:<Print art={{index:example,offer:false,fill:false,place:""}}/>}</div>}
        <div hidden={cabinPreview} className="studio-poster"><Image src={vehicle==="auto"?"/ride.webp":assets.posters[vehicle][lighting] ?? "/studio/vehicle-preview.svg"} alt={assets.posters[vehicle][lighting] ? `${vehicle === "auto" ? "Auto-rickshaw" : "City cab"} ${lighting} studio render` : "Dimensional auto-rickshaw fallback illustration; matching vehicle render pending"} fill priority sizes="(max-width: 900px) 100vw, 70vw" /></div>
        {loaded && <GraphicsBoundary onError={fatal}><Scene vehicle={vehicle} color={color} finish={finish} zones={zones} lighting={lighting} view={view} active={active} playing={playing && !reduced} reduced={reduced} onSelect={select} onError={reportError} onUnavailable={unavailable} onReady={onReady} onCapture={onCapture} onPins={setPins} modelUrl={modelUrl} onModelState={setModelState} /></GraphicsBoundary>}
        {loaded && !previewReady && <p className="studio-loading" role="status">Preparing 3D preview…</p>}
        {previewReady && view === "overview" && <div className="studio-pins">{pins.filter(pin => pin.visible).map(pin => <button key={pin.zone} style={{ left: pin.x, top: pin.y }} aria-label={`Inspect ${placementLabels[pin.zone].toLowerCase()}`} onClick={() => select(pin.zone)}><span>+</span><span>{placementLabels[pin.zone]}</span></button>)}</div>}
        <div className="studio-stage-bottom"><span>01 / {vehicle === "auto" ? "AUTO-RICKSHAW" : "CITY CAB"}</span></div>
      </div>
      {!loaded&&vehicle==="auto"&&<div className="studio-preset-row"><button onClick={()=>{select("screen");zoom(false)}}>Passenger</button><button onClick={()=>{select("screen");zoom(true)}}>Screen close-up</button></div>}
      </div>
      <div className="studio-view-dock" aria-label="Camera views"><button aria-label="Overview" aria-pressed={view === "overview"} onClick={() => { setView("overview"); if (!loaded) enable(); }}>Overview</button>{placements.map(key => <button key={key} aria-label={placementLabels[key]} aria-pressed={view === key} onClick={() => { select(key); if(!loaded) enable(); }}><span className="studio-view-label-full">{placementLabels[key]}</span><span className="studio-view-label-short" aria-hidden="true">{{ screen: "Screen", rear: "Rear", roof: "Roof", side: "Sides" }[key]}</span></button>)}</div>
      </div>
      <details className="studio-comparison"><summary>Compare illustrative concepts</summary><div>{[false,true].map(offer=><figure key={String(offer)}><Print art={{index:example,offer,fill:false,place:""}}/><figcaption>{offer?"Offer and response":"Brand awareness"}</figcaption></figure>)}</div></details>
      {!loaded && reduced && <p className="studio-stage-note">Reduced motion enabled. Camera changes will be instant.</p>}
      <p className="studio-stage-note">Drag to orbit. Use the view buttons to inspect each placement. Scroll passes through normally. Models show configuration geometry; vehicle specifications, permissions and availability require confirmation. <a href="/models/CREDITS.md">3D model credits</a>.</p>
      <div className="studio-export">
        <label><input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)} /> Transparent PNG</label>
        <label className="studio-export-resolution">PNG resolution
          <select aria-label="PNG resolution" value={exportResolution} onChange={event => setExportResolution(event.target.value as StudioExportResolution)}>
            <option value="standard">Standard — up to {studioExportEdges.standard}px</option>
            <option value="high">High quality — up to {studioExportEdges.high}px</option>
            <option value="maximum">Maximum — up to {studioExportEdges.maximum}px</option>
          </select>
        </label>
        <button onClick={() => download(new Blob([configurationBrief(vehicle, color, finish, zones, lighting)], { type: "text/plain" }), "ooro-configuration-brief.txt")}>Download brief</button>
      </div>
      <p className="studio-notice" role="status">{notice}</p>
    </div>
    <aside className="studio-controls" aria-label="Vehicle configuration">
      <section><div className="studio-control-heading"><span>01</span><h2>Surface & light</h2></div>
        <div className="studio-swatches">{paints.map(paint => <button key={paint.name} aria-label={paint.name} aria-pressed={color === paint.color} title={paint.name} style={{ "--swatch": paint.color } as React.CSSProperties} onClick={() => setColor(paint.color)} />)}<label className="studio-custom-color">Custom<input type="color" aria-label="Custom body paint" value={color} onChange={event => setColor(event.target.value)} /></label></div>
        <div className="studio-select-row"><label>Finish<select aria-label="Finish" value={finish} onChange={e => setFinish(e.target.value as Finish)}><option value="satin">Satin</option><option value="metallic">Metallic</option><option value="matte">Matte</option></select></label><label>Lighting<select aria-label="Lighting" value={lighting} onChange={e => setLighting(e.target.value as Lighting)}><option value="night">Night studio</option><option value="day">Daylight</option></select></label></div>
        <p className="studio-hint">Studio HDRI with softbox reflections. No street-location capture is implied.</p>
        <details className="studio-model-import"><summary>Use a production vehicle model</summary><p className="studio-hint">Choose a licensed, self-contained GLB exported to the OORO mesh contract. Draco-compressed geometry is supported. Files stay on your device.</p><label>Vehicle GLB<input aria-label="Production vehicle GLB" type="file" accept=".glb,model/gltf-binary" onChange={event => { void importModel(event.target.files?.[0]).catch(() => setError("Could not read this GLB file.")); event.target.value = ""; }} /></label><p className="studio-filename">{models[vehicle]?.name ?? (assets.models[vehicle] ? "Using credited vehicle model" : "Using built-in configuration geometry")}</p>{models[vehicle] && <button onClick={() => { const old = models[vehicle]; if (old) { ownedUrls.current.delete(old.url); URL.revokeObjectURL(old.url); } setModels(current => ({ ...current, [vehicle]: undefined })); }}>Use built-in geometry</button>}</details>
      </section>
      <section><div className="studio-control-heading"><span>02</span><h2>Placement & creative</h2></div>
        <label className="studio-field">Ad surface<select aria-label="Ad surface" value={zone} onChange={e => select(e.target.value as Placement)}>{placements.map(key => <option key={key} value={key}>{placementLabels[key]}</option>)}</select></label>
        <label className="studio-check"><input type="checkbox" checked={chosen.enabled} onChange={e => setZones(current => ({ ...current, [zone]: { ...current[zone], enabled: e.target.checked } }))} /> Include {placementLabels[zone].toLowerCase()}</label>
        <ArtworkInput onAsset={assign} onError={reportError} />
        <p className="studio-filename">{chosen.artwork?.name ?? "OORO sample creative"}</p>
        {zone==="screen" && <label className="studio-field">Illustrative campaigns<select value="" onChange={e=>{
          if(!e.target.value)return;
          const index=Number(e.target.value);
          sample(index);
          select("screen");if(!loaded && vehicle==="cab")enable();
        }}><option value="">Choose a sample</option>{concepts.map(([name],i)=><option value={i} key={name}>{name}</option>)}</select></label>}
        <div className="studio-preset-row"><button onClick={() => assign(null)}>Sample artwork</button><button onClick={() => assign({ url: "/field/ooro-installation-01.mp4", kind: "video", name: "Original OORO installation film (demo)" })}>Field-film demo</button></div>
        <button className="studio-play" disabled={reduced || !Object.values(zones).some(z => z.artwork?.kind === "video")} aria-pressed={playing && !reduced ? "true" : "false"} onClick={() => setPlaying(!playing)}>{playing && !reduced ? "Pause creative" : "Play creative"}</button>
        {reduced && <p className="studio-hint">Video stays paused under reduced motion.</p>}
        {([ ["scale", "Scale", .5, 3, .05], ["x", "Horizontal offset", -.5, .5, .01], ["y", "Vertical offset", -.5, .5, .01], ["rotation", "Rotation", -180, 180, 1] ] as const).map(([key, label, min, max, step]) => <label key={key} className="studio-slider">{label}<output>{chosen.mapping[key].toFixed(key === "rotation" ? 0 : 2)}{key === "rotation" ? "°" : ""}</output><input aria-label={label} type="range" min={min} max={max} step={step} value={chosen.mapping[key]} onChange={e => setZones(current => ({ ...current, [zone]: { ...current[zone], mapping: { ...current[zone].mapping, [key]: Number(e.target.value) } } }))} /></label>)}
      </section>
      <p className="studio-error" role="alert">{error}</p>
      <p className="studio-hint">Selections carry into your brief. Local files are never attached or transmitted. Exterior wraps and roof placements are concepts subject to feasibility and permission review.</p>
    </aside>
    <div className="studio-action-bar"><button disabled={!previewReady || capturing} onClick={() => void snapshot()}>{capturing ? "Capturing…" : "Save PNG"}</button><Link className="studio-primary" href={inquiryUrl(vehicle, zones, color, finish, lighting)}>Continue to campaign brief <span aria-hidden="true">↗</span></Link></div>
  </div>;
}
