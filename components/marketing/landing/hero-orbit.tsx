"use client";

import { useEffect, useRef } from "react";
import "./hero-orbit.css";

/** Decorative only. Uses the existing logo palette, never its artwork or lettering. */
export function HeroOrbit({ paused }: { paused: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const pause = useRef(paused);
  const refresh = useRef<() => void>(() => {});

  useEffect(() => { pause.current = paused; refresh.current(); }, [paused]);

  useEffect(() => {
    const node = host.current;
    const figure = node?.parentElement;
    if (!node || !figure) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    const lowPower = (device.deviceMemory !== undefined && device.deviceMemory <= 2)
      || (device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 2) || device.connection?.saveData === true;
    let disposed = false, visible = false, unavailable = false, starting = false, drawn = false;
    let generation = 0, frame = 0;
    let idle: number | undefined, timer: number | undefined;
    let pendingContext: WebGL2RenderingContext | null = null;
    let render: ((time: number) => void) | null = null;
    let destroyScene = () => {};
    const active = () => !disposed && visible && !document.hidden && !pause.current && !preference.matches && !lowPower;
    const cancelFrame = () => { cancelAnimationFrame(frame); frame = 0; };
    const releasePending = () => {
      if (pendingContext && !pendingContext.isContextLost()) pendingContext.getExtension("WEBGL_lose_context")?.loseContext();
      pendingContext = null;
    };
    const cancelStart = () => {
      generation++; starting = false;
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) window.clearTimeout(timer);
      idle = timer = undefined;
      releasePending();
    };

    const start = async (ticket: number) => {
      idle = timer = undefined;
      if (!active() || ticket !== generation) return;
      // Probe before importing Three: unsupported WebGL remains a silent CSS fallback.
      const canvas = document.createElement("canvas");
      const options: WebGLContextAttributes = { alpha: true, antialias: true, powerPreference: "low-power" };
      let gl: WebGL2RenderingContext | null;
      try { gl = canvas.getContext("webgl2", options); } catch { gl = null; }
      if (!gl) { unavailable = true; starting = false; node.dataset.state = "fallback"; return; }
      pendingContext = gl;
      try {
        const THREE = await import("three");
        if (!active() || ticket !== generation) return;
        if (gl.isContextLost()) {
          unavailable = true; starting = false; releasePending(); node.dataset.state = "fallback"; return;
        }
        const tokens = getComputedStyle(node);
        // Exact fills from public/ooro-mark.svg, with the current carbon surface.
        const primary = tokens.getPropertyValue("--brand-primary").trim() || "#b5d42d";
        const secondary = tokens.getPropertyValue("--brand-secondary").trim() || "#161a0b";
        const carbon = tokens.getPropertyValue("--surface-void").trim() || "#08090c";
        const renderer = new THREE.WebGLRenderer({ canvas, context: gl, ...options });
        renderer.setClearColor(carbon, 0);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(44, 1, .1, 30);
        camera.position.z = 6.25;
        const geometry = new THREE.TorusGeometry(2.3, .055, 8, 112);
        const material = new THREE.MeshStandardMaterial({
          color: primary, emissive: secondary, emissiveIntensity: .25,
          metalness: .5, roughness: .4, transparent: true, opacity: .48,
        });
        const ribbon = new THREE.Mesh(geometry, material);
        ribbon.scale.set(1.03, 1, .28);
        scene.add(ribbon, new THREE.HemisphereLight(primary, carbon, 1.6));
        const light = new THREE.DirectionalLight(primary, 2.2);
        light.position.set(-3, 4, 5); scene.add(light);
        let targetX = 0, targetY = 0, mouseX = 0, mouseY = 0, elapsed = 0, last = 0;
        let bounds = node.getBoundingClientRect();
        const resize = () => {
          bounds = node.getBoundingClientRect();
          if (gl.isContextLost() || disposed) return;
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.25 : 1.5));
          renderer.setSize(Math.max(1, bounds.width), Math.max(1, bounds.height), false);
          camera.aspect = bounds.width / Math.max(1, bounds.height); camera.updateProjectionMatrix();
        };
        const resizeObserver = new ResizeObserver(resize);
        const pointer = (event: PointerEvent) => {
          targetX = Math.max(-1, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width) * 2 - 1)) * .035;
          targetY = Math.max(-1, Math.min(1, (event.clientY - bounds.top) / Math.max(1, bounds.height) * 2 - 1)) * .025;
        };
        const leave = () => { targetX = targetY = 0; };
        const lost = (event: Event) => {
          event.preventDefault(); unavailable = true; cancelFrame(); destroyScene();
          destroyScene = () => {}; node.dataset.state = "fallback";
        };
        destroyScene = () => {
          cancelFrame(); resizeObserver.disconnect();
          figure.removeEventListener("pointermove", pointer); figure.removeEventListener("pointerleave", leave);
          canvas.removeEventListener("webglcontextlost", lost);
          geometry.dispose(); material.dispose(); scene.clear(); renderer.dispose();
          if (!gl.isContextLost()) renderer.forceContextLoss();
          canvas.remove(); render = null; drawn = false;
        };
        pendingContext = null; starting = false;
        canvas.setAttribute("aria-hidden", "true");
        canvas.addEventListener("webglcontextlost", lost);
        figure.addEventListener("pointermove", pointer, { passive: true });
        figure.addEventListener("pointerleave", leave, { passive: true });
        resizeObserver.observe(node); resize(); node.appendChild(canvas);
        render = (time) => {
          frame = 0;
          if (!active()) { sync(); return; }
          // Slow ambient movement needs only 30 draws/s; no continuous work when paused.
          if (!last || time - last >= 1000 / 30) {
            const delta = last ? Math.min((time - last) / 1000, .05) : 0;
            elapsed += delta; last = time;
            const damping = 1 - Math.exp(-delta * 4);
            mouseX += (targetX - mouseX) * damping; mouseY += (targetY - mouseY) * damping;
            ribbon.rotation.set(.32 + mouseY, -.18 + elapsed * .006 + mouseX, -.3 + elapsed * .005);
            renderer.render(scene, camera); drawn = true;
            if (node.dataset.state !== "ready") node.dataset.state = "ready";
          }
          frame = requestAnimationFrame(render!);
        };
        sync();
      } catch {
        if (ticket === generation && !disposed) {
          unavailable = true; starting = false; releasePending(); destroyScene(); destroyScene = () => {};
          node.dataset.state = "fallback";
        }
      }
    };

    function sync() {
      if (disposed) return;
      if (preference.matches || lowPower) {
        cancelStart(); cancelFrame(); destroyScene(); destroyScene = () => {}; node!.dataset.state = "fallback"; return;
      }
      if (!active()) {
        cancelStart(); cancelFrame(); node!.dataset.state = drawn ? "paused" : "fallback"; return;
      }
      if (render) { if (!frame) frame = requestAnimationFrame(render); return; }
      if (starting || unavailable) return;
      starting = true; node!.dataset.state = "loading";
      const ticket = ++generation;
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(() => { void start(ticket); }, { timeout: 1200 });
      else timer = window.setTimeout(() => { void start(ticket); }, 120);
    }
    refresh.current = sync;
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    intersection.observe(node);
    preference.addEventListener("change", sync); document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true; refresh.current = () => {}; cancelStart(); cancelFrame(); destroyScene();
      intersection.disconnect(); preference.removeEventListener("change", sync); document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return <div ref={host} className="hero-orbit" data-state="fallback" aria-hidden="true">
    <div className="orbit-cabin-orbit hero-orbit-fallback" />
  </div>;
}
