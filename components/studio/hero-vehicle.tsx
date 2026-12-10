"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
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
  const { host, active, reduced, economy } = useViewportActivity("240px 0px");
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
    // The scene is unmounted outside the near-viewport window, so a returning
    // visitor sees the poster until this renderer and its model are ready again.
    if (!active) { setReady(false); setModelState("fallback"); }
  }, [active]);
  useEffect(() => {
    if (!active || reduced || economy || failed) return;
    let cancelled = false;
    let loadTimer = 0;
    const frame = requestAnimationFrame(() => {
      // Two animation frames let the SSR poster and surrounding hero paint first.
      const painted = requestAnimationFrame(() => {
        const load = () => { if (!cancelled && supportsWebGL()) setEnabled(true); };
        loadTimer = window.setTimeout(load, 320);
      });
      cleanupPaint = () => cancelAnimationFrame(painted);
    });
    let cleanupPaint = () => {};
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      cleanupPaint();
      clearTimeout(loadTimer);
    };
  }, [active, reduced, economy, failed]);
  useEffect(() => {
    if (!active || reduced || paused) return;
    let frame = 0;
    let chapterTop = 0, chapterHeight = 1, stageTop = 0, stageHeight = 1, pinTop = 100;
    const chapter = host.current?.closest<HTMLElement>(".orbit-hero-visual-chapter");
    const stage = host.current?.parentElement;
    if (!chapter || !stage) return;
    const measure = () => {
      const chapterBounds = chapter.getBoundingClientRect();
      const stageBounds = stage.getBoundingClientRect();
      chapterTop = chapterBounds.top + window.scrollY;
      chapterHeight = chapterBounds.height;
      stageTop = stageBounds.top + window.scrollY;
      stageHeight = stageBounds.height;
      pinTop = parseFloat(getComputedStyle(stage).top) || 100;
    };
    measure();
    const update = () => {
      frame = 0;
      // Scroll callbacks use cached geometry and scrollY only: no synchronous
      // layout reads run inside the frame-paced scroll path.
      // Phones keep the compact, unpinned layout while the camera makes a
      // restrained orbit as the stage passes through the viewport.
      if (window.matchMedia("(max-width: 767px)").matches) {
        const viewportTop = stageTop - window.scrollY;
        const travel = Math.max(1, window.innerHeight + stageHeight);
        const progress = Math.max(0, Math.min(.36, ((window.innerHeight - viewportTop) / travel) * .36));
        setProgress(current => Math.abs(current - progress) > .004 ? progress : current);
        return;
      }
      const viewportTop = chapterTop - window.scrollY;
      const distance = Math.max(1, chapterHeight - stageHeight);
      const progress = Math.min(1, Math.max(0, (pinTop - viewportTop) / distance));
      setProgress(current => Math.abs(current - progress) > .004 ? progress : current);
    };
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resize = () => { measure(); scroll(); };
    const observer = new ResizeObserver(measure);
    observer.observe(chapter); observer.observe(stage);
    const heroGrid = chapter.closest<HTMLElement>(".orbit-hero-grid");
    if (heroGrid) observer.observe(heroGrid);
    void document.fonts?.ready.then(measure);
    update(); window.addEventListener("scroll", scroll, { passive: true }); window.addEventListener("resize", resize, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", scroll); window.removeEventListener("resize", resize); cancelAnimationFrame(frame); };
  }, [active, reduced, paused, host]);
  const sceneMounted = enabled && active && !failed && !reduced && !economy;
  const state = sceneMounted && ready && (!assets.models.auto || modelState === "ready") ? paused ? "paused" : "ready" : "fallback";
  return <div className="flagship-product" ref={host} data-camera-phase={progress < .45 ? "orbit" : progress < .85 ? "dolly" : "screen"} data-scroll-progress={progress.toFixed(3)} data-state={state}>
    <div className="flagship-product-poster" aria-hidden="true"><Image src="/studio/posters/auto-night-hero.webp" alt="" fill priority unoptimized sizes="(max-width: 699px) 100vw, (max-width: 999px) 55vw, 60vw" /></div>
    {sceneMounted && <GraphicsBoundary onError={onError}><Scene vehicle="auto" color="#186346" finish="satin" zones={zones} lighting="night" view="overview" active={active && !paused} playing={progress >= .85 && !paused} reduced={reduced} interactive={false} scrollProgress={progress} modelUrl={assets.models.auto ?? undefined} onSelect={noop} onError={onError} onUnavailable={onError} onReady={onReady} onModelState={setModelState} onCapture={noop} /></GraphicsBoundary>}
    <div className="flagship-product-label"><span>OORO / VEHICLE CONCEPT</span><Link href="/studio">Open branding studio ↗</Link></div>
  </div>;
}
