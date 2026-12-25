"use client";

import { useEffect, useRef, useState } from "react";

export function FieldVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!("IntersectionObserver" in window)) { setNear(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setNear(true); observer.disconnect(); }
    }, { rootMargin: "400px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <video ref={ref} controls playsInline preload="none"
    poster={near ? "/field/poster.webp" : undefined}
    aria-label="Original OORO field installation footage">
    <source src="/field/ooro-installation-01.mp4" type="video/mp4" />
  </video>;
}
