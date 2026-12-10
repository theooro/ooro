"use client";

import { useEffect, useRef, useState } from "react";

export function useViewportActivity(rootMargin = "0px") {
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [reduced, setReduced] = useState(true);
  const [economy, setEconomy] = useState(true);
  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    const updatePreference = () => setReduced(preference.matches);
    updatePreference();
    setEconomy((device.deviceMemory ?? 8) <= 2 || (device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 2) || device.connection?.saveData === true);
    let visible = false;
    const update = () => setActive(visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); }, { rootMargin });
    if (host.current) observer.observe(host.current);
    preference.addEventListener("change", updatePreference); document.addEventListener("visibilitychange", update);
    return () => { observer.disconnect(); preference.removeEventListener("change", updatePreference); document.removeEventListener("visibilitychange", update); };
  }, [rootMargin]);
  return { host, active, reduced, economy };
}

export function supportsWebGL() {
  const canvas = document.createElement("canvas");
  try {
    const context = canvas.getContext("webgl2", { powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch { return false; }
}
