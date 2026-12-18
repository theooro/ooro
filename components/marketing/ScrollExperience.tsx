"use client";

import { useEffect } from "react";

/** Progressive scroll motion for public marketing pages. Content stays visible without JS. */
export function ScrollExperience() {
  useEffect(() => {
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motionPreference.matches || !("IntersectionObserver" in window)) return;

    const revealObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-visible");
        revealObserver.unobserve(entry.target);
      }
    }, { threshold: 0.12, rootMargin: "0px 0px -48px 0px" });

    const observeReveals = (root: ParentNode) => {
      root.querySelectorAll<HTMLElement>("[data-reveal]:not(.is-visible), main section:not(.is-visible)").forEach((element) => revealObserver.observe(element));
    };

    const page = document.querySelector<HTMLElement>(".calm-site, .public-site");
    if (!page) return () => revealObserver.disconnect();
    observeReveals(page);
    page.classList.add("scroll-motion-ready");

    const mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) {
            if (node.matches("[data-reveal], main section")) revealObserver.observe(node);
            observeReveals(node);
          }
        });
      }
    });
    mutationObserver.observe(page, { childList: true, subtree: true });

    let frame = 0;
    const parallaxNodes = page.querySelectorAll<HTMLElement>("[data-parallax]");
    const updateParallax = () => {
      frame = 0;
      const viewport = window.innerHeight || 1;
      parallaxNodes.forEach((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > viewport) return;
        const progress = (viewport - rect.top) / (viewport + rect.height);
        const offset = Math.max(-18, Math.min(18, (progress - 0.5) * 36));
        node.style.setProperty("--parallax-y", `${offset.toFixed(1)}px`);
      });
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(updateParallax); };
    updateParallax();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    return () => {
      page.classList.remove("scroll-motion-ready");
      revealObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
