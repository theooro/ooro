"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { initialPlacements } from "./studio-config";
import { supportsWebGL, useViewportActivity } from "./use-viewport-activity";
import { GraphicsBoundary } from "./graphics-boundary";
import { emptyVehicleAssets, type VehicleAssets } from "./vehicle-contract";

const Scene = dynamic(() => import("./studio-scene"), { ssr: false });
const zones = initialPlacements();
zones.screen.artwork = { url: "/studio/ooro-sample-ad.mp4", name: "OORO sample creative", kind: "video" };
const noop = () => {};

export function HeroVehicle({ paused, assets = emptyVehicleAssets }: { paused: boolean; assets?: VehicleAssets }) {
  const { host, active, reduced, economy } = useViewportActivity();
  const [enabled, setEnabled] = useState(false), [ready, setReady] = useState(false);
  const [modelState, setModelState] = useState<"ready" | "fallback">("fallback");
  const [failed, setFailed] = useState(false), [progress, setProgress] = useState(0);
  const onReady = useCallback(() => setReady(true), []);
  const onError = useCallback(() => { setFailed(true); setEnabled(false); }, []);
  useEffect(() => {
    // Readiness belongs to the mounted renderer, not the previous motion policy.
    if (reduced || economy || !enabled) setReady(false);
  }, [reduced, economy, enabled]);
  useEffect(() => {
    if (!active || reduced || economy || failed) return;
    let cancelled = false;
    const load = () => { if (!cancelled && supportsWebGL()) setEnabled(true); };
    // Start only after the semantic page, real field poster and fonts have painted.
    const timer = setTimeout(load, 1500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, reduced, economy, failed]);
  useEffect(() => {
    if (!active || reduced || paused || !enabled) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const chapter = host.current?.closest<HTMLElement>(".orbit-hero-visual-chapter");
      const stage = host.current?.parentElement;
      if (!chapter || !stage) return;
      // Phones use the static-flow hero composition; the long camera chapter is
      // reserved for viewports wide enough to show the full vehicle.
      if (window.matchMedia("(max-width: 767px)").matches) { setProgress(0); return; }
      const rect = chapter.getBoundingClientRect();
      const pinTop = parseFloat(getComputedStyle(stage).top) || 100;
      const distance = Math.max(1, rect.height - stage.getBoundingClientRect().height);
      setProgress(Math.min(1, Math.max(0, (pinTop - rect.top) / distance)));
    };
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update(); window.addEventListener("scroll", scroll, { passive: true }); window.addEventListener("resize", scroll, { passive: true });
    return () => { window.removeEventListener("scroll", scroll); window.removeEventListener("resize", scroll); cancelAnimationFrame(frame); };
  }, [active, reduced, paused, enabled, host]);
  return <div className="flagship-product" ref={host} data-camera-phase={progress < .45 ? "orbit" : progress < .85 ? "dolly" : "screen"} data-scroll-progress={progress.toFixed(3)} data-state={ready && (!assets.models.auto || modelState === "ready") && enabled && !reduced && !economy ? active && !paused ? "ready" : "paused" : "fallback"}>
    <div className="flagship-product-poster" aria-hidden="true" style={assets.posters.auto.night ? { backgroundImage: `url("${assets.posters.auto.night}")` } : undefined} />
    {enabled && !failed && !reduced && !economy && <GraphicsBoundary onError={onError}><Scene vehicle="auto" color="#186346" finish="satin" zones={zones} lighting="night" view="overview" active={active && !paused} playing={progress >= .85 && !paused} reduced={reduced} interactive={false} scrollProgress={progress} modelUrl={assets.models.auto ?? undefined} onSelect={noop} onError={onError} onUnavailable={onError} onReady={onReady} onModelState={setModelState} onCapture={noop} /></GraphicsBoundary>}
    <div className="flagship-product-label"><span>OORO / VEHICLE CONCEPT</span><Link href="/studio">Open branding studio ↗</Link></div>
  </div>;
}
