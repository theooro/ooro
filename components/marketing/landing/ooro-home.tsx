"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, ChevronLeft, ChevronRight, Check, Maximize2, Minus, Plus, RotateCcw, Sun, Moon, Volume2, VolumeX, Menu, X, Play, Pause, MapPin, ScanLine, SkipForward, WifiOff, Crosshair, Cpu, ShieldCheck } from "lucide-react";
import { Brand } from "@/components/brand";
import { FieldFilmButton } from "../field-film-button";
import { Footer } from "../footer";
import { HeroVehicle } from "@/components/studio/hero-vehicle";
import { emptyVehicleAssets, type VehicleAssets } from "@/components/studio/vehicle-contract";
import "./ooro-home.css";
import "./flagship-home.css";

import cabinView from "./media/passenger-display.webp";

const navigationLinks = [
  ["How it works", "#campaign-process"], ["Field work", "#reality"],
  ["Why OORO", "#features"], ["Coverage", "/coverage"],
] as const;
function PassengerView() {
  return <figure className="orbit-passenger-view">
    <div className="orbit-passenger-photo"><Image src={cabinView} alt="OORO passenger-facing display mounted inside an auto-rickshaw, seen from the rear passenger seat" priority sizes="(max-width: 699px) 100vw, 50vw" /></div>
    <div className="orbit-cabin-stamp"><Image src="/ooro-mark.svg" alt="" width={36} height={36} /><span>INSIDE THE RIDE<br /><small>ORIGINAL OORO INSTALLATION FOOTAGE</small></span></div>
    <figcaption><span>PASSENGER VIEW / BENGALURU</span><span>15.6″ & 18″ FORMATS</span></figcaption>
  </figure>;
}

const journeys = [
  { title: "Their ride. Their choice.", label: "SKIP-CONTROL AD ENGINE", text: "A little attention goes a long way. Passengers stay in control of what they watch.", icon: SkipForward, screen: "Something worth watching.", detail: "Skip when you want →" },
  { title: "A useful moment in between.", label: "CITY INTERSTITIALS", text: "Make room for local discoveries, city information and a little everyday utility.", icon: MapPin, screen: "Hello, Bengaluru.", detail: "Your next discovery is around the corner." },
  { title: "See it. Scan it. Keep it.", label: "QR REWARDS", text: "Turn a passing moment into a next step. Scan an offer and take it along for the ride.", icon: ScanLine, screen: "Good things. One scan away.", detail: "Illustrative reward experience" },
  { title: "Every journey tells a story.", label: "JOURNEY TELEMETRY", text: "Connect campaign playback to route context, with reporting built around verified activity.", icon: Crosshair, screen: "A moving point of view.", detail: "Playback + route context" },
];
const formats = [
  { name: "The brand moment", type: "FULL-SCREEN VIDEO", title: "Big screen.\nSmall world.", text: "A focused video creative that introduces your brand during everyday rides.", duration: "VIDEO / CREATIVE REVIEW REQUIRED" },
  { name: "The local discovery", type: "HYPERLOCAL CREATIVE", title: "Right here.\nAround the corner.", text: "A neighborhood message designed around your preferred Bengaluru corridors.", duration: "LOCAL / COVERAGE SUBJECT TO CONFIRMATION" },
  { name: "The next step", type: "QR-LED OFFER", title: "A little scan.\nA new connection.", text: "Bring a QR code to your creative so interested passengers can continue on their phones.", duration: "QR / LANDING PAGE REVIEW REQUIRED" },
  { name: "The everyday reminder", type: "STATIC DISPLAY", title: "Stay on\ntheir radar.", text: "One clear message, a memorable visual and a reason to remember your business.", duration: "IMAGE / CREATIVE REVIEW REQUIRED" },
];

function SectionLabel({ children, number }: { children: React.ReactNode; number: string }) {
  return <p className="orbit-eyebrow"><span>{number}</span><span className="orbit-label-line" />{children}</p>;
}

function HardwareSimulator() {
  const [mode, setMode] = useState(0);
  const [brightness, setBrightness] = useState(80);
  const [night, setNight] = useState(false);
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const content = journeys[mode];
  useEffect(() => () => { void audio.current?.close(); }, []);
  const click = () => {
    if (!sound) return;
    try {
      const context = audio.current ?? new AudioContext(); audio.current = context;
      void context.resume();
      const oscillator = context.createOscillator(); const gain = context.createGain();
      oscillator.type = "triangle"; oscillator.frequency.setValueAtTime(720, context.currentTime); oscillator.frequency.exponentialRampToValueAtTime(180, context.currentTime + .025);
      gain.gain.setValueAtTime(.045, context.currentTime); gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .04);
      oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + .045);
    } catch { /* Audio is optional; the simulator remains usable without it. */ }
  };
  const choose = (index: number) => { setMode(index); click(); };
  return <section id="hardware" className="orbit-section orbit-hardware">
    <div className="orbit-shell">
      <div className="orbit-section-head"><div><SectionLabel number="01">THE SCREEN, REIMAGINED</SectionLabel><h2>Built for the ride.<br /><span>Tuned to the passenger.</span></h2></div><p>Meet the screen inside the journey. Turn the dial, change the mood, and try a passenger-first experience.</p></div>
      <div className="orbit-simulator">
        <div className={`orbit-device-wrap ${night ? "is-night" : ""}`}>
          <div className="orbit-cabin-demo"><Image src={cabinView} alt="OORO in-cabin screen secured to the auto-rickshaw partition, viewed from the passenger seat" sizes="(max-width: 999px) 90vw, 55vw" /><div className="orbit-device"><div className="orbit-device-screen" style={{ filter: `brightness(${brightness / 100})` }}>
            <div className="orbit-screen-top"><Image src="/ooro-mark.svg" width={44} height={44} alt="OORO" /><span>YOUR RIDE. YOUR MOMENT.</span><span>DEMO</span></div>
            <div className="orbit-screen-creative" key={mode}><p className="orbit-mono">{content.label}</p><h3>{content.screen}</h3>{mode === 2 ? <div className="orbit-scan-art" aria-hidden="true"><ScanLine size={50} /></div> : <div className="orbit-screen-orbits" aria-hidden="true"><i /><i /></div>}<p>{content.detail}</p></div>
            <div className="orbit-screen-bottom"><span><span className="orbit-dot" /> OORO PASSENGER EXPERIENCE</span><span>{String(mode + 1).padStart(2, "0")} / 04</span></div>
          </div></div></div>
          <p className="orbit-demo-caption">PASSENGER VIEW · SIMULATED SCREEN CONTENT</p>
        </div>
        <div className="orbit-control-panel">
          <div className="orbit-panel-top"><span className="orbit-mono">PASSENGER CONTROLS</span><button className="orbit-icon-button" aria-label={sound ? "Mute mechanical feedback" : "Enable mechanical feedback"} aria-pressed={sound} onClick={() => setSound(!sound)}>{sound ? <Volume2 size={17} /> : <VolumeX size={17} />}</button></div>
          <div className="orbit-dial-row"><div className="orbit-dial-ticks"><div className="orbit-dial" style={{ "--dial-angle": `${mode * 80 - 120}deg` } as CSSProperties}><span /><input aria-label="Screen experience mode" type="range" min="0" max="3" step="1" value={mode} aria-valuetext={content.label} onChange={(event) => choose(Number(event.target.value))} /></div><span className="orbit-dial-caption">TURN TO EXPLORE</span></div><div><span className="orbit-mono orbit-accent">MODE {String(mode + 1).padStart(2, "0")}</span><strong>{["Ad experience", "City utility", "Instant rewards", "Journey context"][mode]}</strong><p>Four ways to make a ride count.</p></div></div>
          <div className="orbit-mode-buttons" aria-label="Screen mode">{journeys.map((journey, index) => <button key={journey.label} aria-pressed={mode === index} onClick={() => choose(index)}>{String(index + 1).padStart(2, "0")}<journey.icon size={18} /><span>{["Watch", "Discover", "Reward", "Journey"][index]}</span></button>)}</div>
          <div className="orbit-brightness"><label htmlFor="orbit-brightness">Brightness <span>{brightness}%</span></label><div><Sun size={16} /><input id="orbit-brightness" type="range" min="35" max="100" value={brightness} onChange={(event) => setBrightness(Number(event.target.value))} /></div></div>
          <div className="orbit-rocker-row"><span><strong>Cabin light</strong><small>{night ? "Night mode" : "Day mode"}</small></span><button role="switch" aria-label="Night mode" aria-checked={night} className="orbit-rocker" onClick={() => { setNight(!night); click(); }}><Sun size={17} /><Moon size={17} /><span /></button></div>
          <button className="orbit-skip-button" onClick={() => choose((mode + 1) % 4)}>Skip to next experience <SkipForward size={16} /></button>
        </div>
      </div>
      <div className="orbit-hardware-specs"><span>15.6″ & 18″ <small>DISPLAY FORMATS</small></span><span>IPS <small>ANTI-GLARE DISPLAY</small></span><span>EDGE <small>OFFLINE-FIRST PLAYBACK</small></span><span>YOU <small>ALWAYS IN CONTROL</small></span></div>
    </div>
  </section>;
}

// Neighborhood examples already published at /bengaluru; positions are schematic.
const routes = [
  { name: "Indiranagar", x: 650, y: 165, note: "A neighborhood discovery concept for cafés, retail and everyday essentials." },
  { name: "Koramangala", x: 445, y: 425, note: "An illustrative creative for food, fitness and neighborhood businesses." },
  { name: "Marathahalli", x: 790, y: 320, note: "A local brand introduction designed around everyday journeys." },
  { name: "BTM Layout", x: 300, y: 560, note: "An illustrative campaign preference for local shops and services." },
];

function FleetExplorer() {
  const [selected, setSelected] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const drag = useRef({ x: 0, y: 0, px: 0, py: 0 });
  const clamp = (value: number) => Math.max(-150, Math.min(150, value));
  const choose = (index: number) => { setSelected(index); setPan({ x: 0, y: 0 }); setZoom(1); };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    setPan({ x: clamp(drag.current.px + event.clientX - drag.current.x), y: clamp(drag.current.py + event.clientY - drag.current.y) });
  };
  return <section id="network" className="orbit-section orbit-network" aria-labelledby="orbit-network-title"><div className="orbit-shell">
    <div className="orbit-section-head"><div><SectionLabel number="04">THE CITY IS YOUR CANVAS</SectionLabel><h2 id="orbit-network-title">Neighborhoods.<br /><span>Connected by movement.</span></h2></div><p>Start with the Bengaluru areas that matter to your business. These are planning examples; OORO confirms eligible vehicles and screens for each campaign.</p></div>
    <div className="orbit-map-layout">
      <div className="orbit-map" aria-label="Illustrative Bengaluru neighborhood map" onPointerDown={(event) => {
        // Touch stays with the browser: vertical swipes and pinch zoom never lock the page.
        if (event.pointerType !== "mouse" || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
        event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y };
      }} onPointerMove={move} onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} onPointerCancel={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}>
        <div className="orbit-map-stamp"><span>BLR / NEIGHBORHOOD EXPLORER</span><span>ILLUSTRATIVE / DEMO</span></div>
        <div className="orbit-map-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <svg viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true" className="orbit-map-svg">
            <defs><pattern id="orbit-map-grid" width="55" height="55" patternUnits="userSpaceOnUse"><path d="M55 0H0V55" fill="none" stroke="currentColor" strokeWidth=".8" /></pattern></defs><rect width="1000" height="700" fill="url(#orbit-map-grid)" />
            <g className="orbit-map-streets" fill="none"><path d="M50 210 240 155 450 180 650 165 930 95 M80 470 300 400 445 425 790 320 950 355 M120 650 300 560 600 580 910 500 M200 50 270 240 300 560 375 670 M500 30 580 250 445 425 535 655 M850 40 790 320 820 650" /></g>
            <path className="orbit-map-route" d="M300 560 Q360 470 445 425 T650 165 Q755 190 790 320" fill="none" />
            <circle className="orbit-map-radar" cx={routes[selected].x} cy={routes[selected].y} r="75" />
          </svg>
          {routes.map((route, index) => <button key={route.name} className={`orbit-map-node ${selected === index ? "is-selected" : ""}`} style={{ left: `${route.x / 10}%`, top: `${route.y / 7}%` }} aria-pressed={selected === index} onClick={() => choose(index)}><i /><span>{route.name}</span></button>)}
        </div>
        <div className="orbit-map-legend"><span><i /> Neighborhood example</span><span><b /> Schematic connection</span></div>
        <div className="orbit-map-controls"><button aria-label="Zoom in" disabled={zoom >= 1.6} onClick={() => setZoom(Math.min(1.6, +(zoom + .2).toFixed(1)))}><Plus size={17} /></button><button aria-label="Zoom out" disabled={zoom <= .8} onClick={() => setZoom(Math.max(.8, +(zoom - .2).toFixed(1)))}><Minus size={17} /></button><button aria-label="Reset map view" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}><RotateCcw size={16} /></button><span>{Math.round(zoom * 100)}%</span></div>
        <div className="orbit-map-pan" aria-label="Pan map"><button aria-label="Pan map left" onClick={() => setPan({ ...pan, x: clamp(pan.x + 60) })}>←</button><button aria-label="Pan map up" onClick={() => setPan({ ...pan, y: clamp(pan.y + 60) })}>↑</button><button aria-label="Pan map down" onClick={() => setPan({ ...pan, y: clamp(pan.y - 60) })}>↓</button><button aria-label="Pan map right" onClick={() => setPan({ ...pan, x: clamp(pan.x - 60) })}>→</button></div>
      </div>
      <aside className="orbit-route-panel"><span className="orbit-mono orbit-accent">CHOOSE A NEIGHBORHOOD</span><div className="orbit-route-options" aria-label="Choose an illustrative neighborhood">{routes.map((route, index) => <button key={route.name} aria-pressed={selected === index} onClick={() => choose(index)}>{route.name}<ArrowUpRight size={15} /></button>)}</div><div className="orbit-route-detail" aria-live="polite"><MapPin size={22} /><h3>{routes[selected].name}</h3><p className="orbit-mono">CAMPAIGN PLANNING EXAMPLE</p><p>{routes[selected].note}</p></div><Link href="/coverage" className="orbit-text-link">Ask about real coverage <ArrowUpRight size={16} /></Link><small>Schematic map, not geographic routing. Demo nodes are not live fleet positions, guaranteed coverage or impression counts.</small></aside>
    </div>
    <p className="orbit-network-note">Planning for another area? <Link href="/bengaluru">Explore Bengaluru campaign options</Link>.</p>
  </div></section>;
}

function CampaignGallery() {
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(3);
  const [interacting, setInteracting] = useState(false);
  const [carouselPaused, setCarouselPaused] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (interacting || carouselPaused) return;
    const timer = window.setInterval(() => { if (!document.hidden && !reduced.matches) setPage(current => (current + 1) % formats.length); }, 8000);
    return () => window.clearInterval(timer);
  }, [interacting, carouselPaused]);
  const format = formats[page];
  return <section id="campaigns" className="orbit-section orbit-campaigns"><div className="orbit-shell">
    <div className="orbit-section-head"><div><SectionLabel number="05">A FORMAT FOR YOUR NEXT MOVE</SectionLabel><h2>Your story.<br /><span>A new place to show up.</span></h2></div><p>From a neighborhood discovery to a citywide introduction. Find a starting point for your creative.</p></div>
    <div className="orbit-format-layout" onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)} onFocus={() => setInteracting(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false); }}><div className="orbit-format-preview"><span className="orbit-mono">CREATIVE CONCEPT / {String(page + 1).padStart(2, "0")}</span><Image src="/ooro-mark.svg" width={75} height={75} alt="OORO" /><h3 key={page}>{format.title}</h3><span className="orbit-format-orbit" aria-hidden="true" /><p>{format.type}</p></div><div className="orbit-format-info"><span className="orbit-mono orbit-accent">CAMPAIGN FORMAT {String(page + 1).padStart(2, "0")}</span><h3>{format.name}</h3><p>{format.text}</p><span className="orbit-format-duration orbit-mono">{format.duration}</span><Link href="/advertise" className="orbit-text-link">Plan this format <ArrowUpRight size={17} /></Link><div className="orbit-pagination"><button className="orbit-soft" aria-label={carouselPaused ? "Resume campaign format rotation" : "Pause campaign format rotation"} onClick={() => setCarouselPaused(!carouselPaused)}>{carouselPaused ? <Play size={18} /> : <Pause size={18} />}</button><button className="orbit-soft" aria-label="Previous campaign format" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button><output aria-live="polite">{String(page + 1).padStart(2, "0")} <span>/ 04</span></output><button className="orbit-soft" aria-label="Next campaign format" disabled={page === 3} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button></div></div></div>
    <div className="orbit-gallery-heading"><h3>A few ways to imagine it.</h3><span className="orbit-mono">ILLUSTRATIVE CREATIVE PREVIEWS</span></div><div className="orbit-creative-grid">{Array.from({ length: count }, (_, index) => <article className={`orbit-creative orbit-creative-${index % 3}`} key={index}><span className="orbit-mono">CONCEPT / {String(index + 1).padStart(2, "0")}</span><h4>{["Your next\nfavorite café.", "Good energy.\nGreat company.", "Around here.\nFor you.", "Made for\nyour everyday.", "A fresh\npoint of view.", "Meet you\non the way."][index]}</h4><span className="orbit-creative-circle" aria-hidden="true" /><span className="orbit-mono">{["FOOD & BEVERAGE", "LIFESTYLE", "LOCAL SERVICES", "RETAIL", "WELLNESS", "CITY DISCOVERY"][index]} <ArrowUpRight size={16} /></span></article>)}</div>
    <div className="orbit-placement-heading"><div><span className="orbit-mono orbit-accent">AD SPACES / 03</span><h3>Choose your place in the journey.</h3></div><p>Start with a format, then confirm dates and available inventory with our team. <Link href="/studio" className="orbit-text-link">Preview your branding ↗</Link> <span>Illustrative simulation.</span></p></div>
    <div className="orbit-placement-grid" aria-label="Campaign placement options">
      {[
        { label: "01 / IN-CAB", title: "A screen inside the ride.", text: "Passenger-facing 15.6″ and 18″ display formats for video, static creative and useful city messages." },
        { label: "02 / NEIGHBORHOOD", title: "Plan around preferred areas.", text: "Shape a Bengaluru brief around the neighborhoods that matter. Final routes depend on confirmed inventory." },
        { label: "03 / INTERACTIVE", title: "Give the message a next step.", text: "Use a QR-led creative concept to let interested passengers continue on their own device." },
      ].map((placement) => <article className="orbit-placement-card" key={placement.label}>
        <span className="orbit-mono">{placement.label}</span><h4>{placement.title}</h4><p>{placement.text}</p>
        <div className="orbit-placement-actions"><Link href="/advertise" className="orbit-placement-primary">Plan a campaign <ArrowUpRight size={15} /></Link><Link href="/coverage" className="orbit-placement-secondary">Explore coverage</Link></div>
      </article>)}
    </div>
    <div className="orbit-load-more"><p role="status">{count} of 6 creative concepts shown · These are previews, not live feeds.</p><button className="orbit-button orbit-button-glass" disabled={count === 6} onClick={() => setCount(Math.min(6, count + 3))}>{count === 6 ? "All previews loaded" : "Load more screen previews"}{count === 6 ? <Check size={17} /> : <Plus size={17} />}</button></div>
  </div></section>;
}

function MovingRoadSection() {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = section.current;
    if (!node || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(([entry]) => {
      node.dataset.inView = String(entry.isIntersecting);
    }, { rootMargin: "80px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <section ref={section} id="always-moving" className="orbit-section orbit-road-section" aria-labelledby="orbit-road-title">
    <div className="orbit-shell">
      <div className="orbit-section-head"><div><SectionLabel number="08">MOBILITY, MADE MEDIA</SectionLabel><h2 id="orbit-road-title">Always moving.<br /><span>Always part of the city.</span></h2></div><p>OORO brings passenger-facing screens into the journeys people already make across Bengaluru.</p></div>
    </div>
    <div className="orbit-road-lane" aria-hidden="true"><div className="orbit-road-car"><svg viewBox="0 0 72 112" role="presentation">
      <path className="road-car-body" d="M24 5h24l8 14 5 22v48l-8 16H19l-8-16V41l5-22z" />
      <path className="road-car-glass" d="m20 25 4-11h24l4 11-3 10H23z" />
      <rect className="road-car-canopy" x="20" y="40" width="32" height="37" rx="7" />
      <path className="road-car-seat" d="M25 50h22v17H25z" />
      <path className="road-car-rear" d="M20 82h32l4 7-5 10H21l-5-10z" />
      <rect className="road-car-wheel" x="3" y="29" width="8" height="19" rx="3" /><rect className="road-car-wheel" x="61" y="29" width="8" height="19" rx="3" />
      <rect className="road-car-wheel" x="8" y="78" width="8" height="18" rx="3" /><rect className="road-car-wheel" x="56" y="78" width="8" height="18" rx="3" />
    </svg></div></div>
    <div className="orbit-shell orbit-road-capabilities">
      {[
        { number: "01", title: "Built for the passenger.", text: "Passenger-first controls make the screen experience clear and considerate." },
        { number: "02", title: "Planned for the city.", text: "Choose preferred Bengaluru neighborhoods; campaign coverage is confirmed before booking." },
        { number: "03", title: "Grounded in playback.", text: "Review campaign activity through playback records where device reporting is available." },
      ].map((item) => <article className="orbit-road-card" key={item.number}><span className="orbit-mono">{item.number} / OORO</span><h3>{item.title}</h3><p>{item.text}</p></article>)}
    </div>
  </section>;
}

function Estimator() {
  const [screens, setScreens] = useState(10);
  const [days, setDays] = useState(7);
  return <div className="orbit-estimator"><span className="orbit-mono">YOUR CAMPAIGN, AT A GLANCE</span><label htmlFor="orbit-screens">Preferred screens <output>{screens}</output></label><input id="orbit-screens" type="range" min="5" max="100" step="5" value={screens} onChange={(event) => setScreens(Number(event.target.value))} /><label htmlFor="orbit-days">Campaign length<select id="orbit-days" value={days} onChange={(event) => setDays(Number(event.target.value))}><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></label><div className="orbit-estimate-total"><output aria-live="polite">{(screens * days).toLocaleString("en-IN")}</output><span>PLANNED SCREEN-DAYS<br />{screens} SCREENS × {days} DAYS</span></div><p>A planning estimate, not a price or reach forecast. Inventory and rates are confirmed by our team.</p><a href={`mailto:jay@theooro.com?subject=${encodeURIComponent("OORO campaign enquiry")}&body=${encodeURIComponent(`Hello OORO,\n\nI would like to discuss a Bengaluru campaign.\nPreferred screens: ${screens}\nCampaign length: ${days} days\nPlanning total: ${screens * days} screen-days\n\nPlease confirm coverage, available inventory and pricing.`)}`} className="orbit-button orbit-button-lime">Discuss this campaign <ArrowUpRight size={18} /></a></div>;
}

export function OoroHome({ assets = emptyVehicleAssets }: { assets?: VehicleAssets }) {
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const marquee = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const mobileNav = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState(false);
  const [compressed, setCompressed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [journey, setJourney] = useState(0);
  const nav = navigationLinks;
  const closeMenu = () => setMenu(false);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let observer: IntersectionObserver | undefined;
    const observe = () => {
      observer?.disconnect();
      if (preference.matches) return;
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) if (entry.isIntersecting) {
          entry.target.classList.add("orbit-entered"); observer?.unobserve(entry.target);
        }
      }, { threshold: .1 });
      root.current?.querySelectorAll(".orbit-section-head").forEach((node) => observer?.observe(node));
    };
    observe(); preference.addEventListener("change", observe);
    return () => { observer?.disconnect(); preference.removeEventListener("change", observe); };
  }, []);
  useEffect(() => {
    const node = marquee.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => node.style.setProperty("--marquee-state", entry.isIntersecting ? "running" : "paused"));
    observer.observe(node);
    const resize = () => { if (window.innerWidth >= 1000) setMenu(false); };
    window.addEventListener("resize", resize, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("resize", resize); };
  }, []);
  useEffect(() => {
    const scroll = () => setCompressed(window.scrollY > 35);
    scroll(); window.addEventListener("scroll", scroll, { passive: true });
    return () => window.removeEventListener("scroll", scroll);
  }, []);
  useEffect(() => {
    if (!menu) return;
    mobileNav.current?.querySelector("a")?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setMenu(false); menuRef.current?.focus({ preventScroll: true }); }
    };
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !header.current?.contains(event.target)) setMenu(false);
    };
    document.addEventListener("keydown", key); document.addEventListener("pointerdown", outside);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", outside); };
  }, [menu]);

  const goJourney = (index: number) => {
    const next = Math.max(0, Math.min(3, index)); setJourney(next);
    const node = track.current; if (!node) return;
    const card = node.children[next] as HTMLElement;
    node.scrollTo({ left: card.offsetLeft - (node.children[0] as HTMLElement).offsetLeft, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };

  return <div ref={root} className={`orbit-site ${paused ? "orbit-paused" : ""}`}>
    <a className="orbit-skip" href="#main-content">Skip to content</a>
    <header ref={header} onBlur={(event) => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setMenu(false); }} className={`orbit-header ${compressed ? "is-compressed" : ""}`}><div className="orbit-shell orbit-nav"><Brand dark asset="original" /><nav aria-label="Primary navigation">{nav.map(([label, href]) => <a key={href} href={href}>{label}</a>)}</nav><div className="orbit-nav-actions"><Link href="/login" className="orbit-login">Log in <ArrowUpRight size={12} /></Link><Link href="/advertise" className="orbit-button orbit-button-lime">Launch campaign <ArrowUpRight size={16} /></Link><button ref={menuRef} className="orbit-menu-toggle orbit-icon-button" aria-label={menu ? "Close navigation" : "Open navigation"} aria-expanded={menu} aria-controls="orbit-mobile-nav" onClick={() => setMenu(!menu)}>{menu ? <X /> : <Menu />}</button></div></div>{menu && <nav ref={mobileNav} id="orbit-mobile-nav" className="orbit-mobile-nav" aria-label="Mobile navigation">{nav.map(([label, href]) => <a key={href} href={href} onClick={closeMenu}>{label}<ArrowUpRight size={17} /></a>)}<Link href="/advertise" onClick={closeMenu}>Launch campaign <ArrowUpRight size={17} /></Link><Link href="/login" onClick={closeMenu}>Log in</Link></nav>}</header>
    <main id="main-content">
      <section id="top" className="orbit-hero"><div className="orbit-shell orbit-hero-grid"><div className="orbit-hero-copy"><p className="orbit-eyebrow"><span className="orbit-dot" /> A NEW MEDIUM. A MOVING CITY.</p><h1>Attention <br />in <span>motion.</span><span className="orbit-offering">Passenger-screen advertising in Bengaluru.</span></h1><p className="orbit-hero-description">Put your brand on passenger-facing digital displays inside auto-rickshaws and cabs. Plan a Bengaluru campaign around the neighborhoods that matter to your business.</p><div className="orbit-hero-actions"><Link href="/advertise" className="orbit-button orbit-button-lime">Launch campaign <ArrowUpRight size={18} /></Link><a href="#hardware" className="orbit-button orbit-button-glass">Explore the screen <ArrowDown size={16} /></a></div><p className="orbit-hero-note"><Check size={13} /> Bengaluru first. Availability confirmed before booking.</p></div><div className="orbit-hero-visual-chapter"><div className="orbit-hero-visual"><HeroVehicle paused={paused} assets={assets} /><PassengerView /><span className="orbit-visual-coordinate orbit-mono">12.9716° N / 77.5946° E</span></div></div></div><div className="orbit-shell orbit-hero-bottom"><div><span className="orbit-mono">01 / THE EVERYDAY, REIMAGINED</span><p>Real journeys. Meaningful connections.</p></div><a href="#hardware" className="orbit-scroll-cue" aria-label="Scroll to the screen"><ArrowDown size={20} /></a><div className="orbit-hero-index"><span>15.6″ / 18″</span><span className="orbit-mono">SMART PASSENGER DISPLAYS</span></div></div></section>
      <div ref={marquee} className="orbit-marquee-band"><div className="orbit-marquee"><div>{[0, 1].map((duplicate) => <span key={duplicate} aria-hidden={duplicate === 1}>{["BRANDS IN MOTION", "BENGALURU", "PASSENGER FIRST", "AUTOS + CABS", "HYPERLOCAL BY DESIGN"].map((text) => <span key={text}>{text}<Image src="/ooro-mark.svg" width={40} height={40} alt="" /></span>)}</span>)}</div></div><button aria-label={paused ? "Resume ambient motion" : "Pause ambient motion"} onClick={() => setPaused(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}</button></div>
      <HardwareSimulator />
      <section id="features" className="orbit-section orbit-features"><div className="orbit-shell"><div className="orbit-section-head"><div><SectionLabel number="02">PURPOSE IN EVERY PIXEL</SectionLabel><h2>More than a screen.<br /><span>A smarter way to show up.</span></h2></div><p>Thoughtful hardware. Passenger-first interactions. An advertising medium designed for the real world.</p></div><div className="orbit-bento">
        <article className="orbit-bento-card orbit-bento-wide"><span className="orbit-card-index">01 / THE HARDWARE</span><Maximize2 /><h3>Small footprint.<br />Full-size presence.</h3><p>15.6″ and 18″ anti-glare IPS displays, designed for the passenger&apos;s point of view.</p><div className="orbit-mini-cabin"><Image src={cabinView} alt="OORO display attached inside an auto-rickshaw cabin" sizes="(max-width: 699px) 90vw, 30vw" loading="eager" /></div><span className="orbit-card-foot">TWO SIZES. ONE CLEAR PURPOSE.</span></article>
        {[{ icon: SkipForward, title: "Attention is earned.", text: "Passenger skip controls put choice at the center of the experience.", label: "PASSENGER FIRST" }, { icon: Crosshair, title: "Be locally relevant.", text: "Plan around preferred neighborhoods and corridors, subject to available inventory.", label: "HYPERLOCAL PLANNING" }, { icon: WifiOff, title: "The ride goes on.", text: "Offline-first edge caching keeps approved content ready when connectivity changes.", label: "EDGE PLAYBACK" }, { icon: ShieldCheck, title: "Proof over promises.", text: "Playback verification gives campaigns a measurable record beyond a screen being switched on.", label: "IMPRESSION VERIFICATION" }, { icon: Cpu, title: "Intelligence on board.", text: "Device-side analytics connect screen health, playback events and journey context.", label: "EDGE ANALYTICS" }].map((card, index) => <article key={card.title} className="orbit-bento-card"><span className="orbit-card-index">{String(index + 2).padStart(2, "0")} / {card.label}</span><card.icon size={25} /><h3>{card.title}</h3><p>{card.text}</p><span className="orbit-card-foot">DESIGNED FOR REAL-WORLD OPERATIONS <ArrowUpRight size={15} /></span></article>)}
      </div></div></section>
      <section id="experience" className="orbit-section orbit-experience"><div className="orbit-shell"><div className="orbit-section-head"><div><SectionLabel number="03">A BETTER JOURNEY, BY DESIGN</SectionLabel><h2>A passenger.<br /><span>Never a captive audience.</span></h2></div><div className="orbit-journey-navigation"><span className="orbit-mono">{String(journey + 1).padStart(2, "0")} / 04</span><button className="orbit-soft" aria-label="Previous passenger step" disabled={journey === 0} onClick={() => goJourney(journey - 1)}><ChevronLeft size={19} /></button><button className="orbit-soft" aria-label="Next passenger step" disabled={journey === 3} onClick={() => goJourney(journey + 1)}><ChevronRight size={19} /></button></div></div><div className="orbit-journey-window"><div ref={track} className="orbit-journey-track" role="region" aria-label="Passenger journey — scroll horizontally or use the step buttons" tabIndex={0} onScroll={(event) => {
          const node = event.currentTarget;
          const cards = Array.from(node.children) as HTMLElement[];
          const origin = cards[0].offsetLeft;
          const nearest = cards.reduce((best, card, index) => Math.abs(card.offsetLeft - origin - node.scrollLeft) < Math.abs(cards[best].offsetLeft - origin - node.scrollLeft) ? index : best, 0);
          setJourney(nearest);
        }}>{journeys.map((item, index) => <article className="orbit-journey-card" key={item.label}><div className="orbit-journey-art"><item.icon size={38} strokeWidth={1.3} /><span className="orbit-journey-number">0{index + 1}</span><div className="orbit-journey-art-orbit" /><span className="orbit-mono">{item.label}</span></div><div className="orbit-journey-copy"><span className="orbit-mono">THE PASSENGER EXPERIENCE / 0{index + 1}</span><h3>{item.title}</h3><p>{item.text}</p></div></article>)}</div></div><div className="orbit-journey-progress" aria-label="Passenger journey steps">{journeys.map((item, index) => <button key={item.label} aria-label={`Passenger step ${index + 1}: ${item.label}`} aria-current={journey === index ? "step" : undefined} onClick={() => goJourney(index)}><span /></button>)}</div></div></section>
      <FleetExplorer />
      <CampaignGallery />
      <section id="reality" className="orbit-section orbit-field"><div className="orbit-shell"><div className="orbit-section-head"><div><SectionLabel number="06">ON THE GROUND</SectionLabel><h2>Real streets.<br /><span>Real people. Real OORO.</span></h2></div><p>Behind the technology, there&apos;s a team doing the work. Original photography and installation footage from Bengaluru.</p></div><div className="orbit-field-grid"><figure className="orbit-field-photo"><Image src="/field/ooro-bengaluru-auto-02.webp" alt="OORO field team beside a Bengaluru auto-rickshaw" fill sizes="(max-width: 700px) 90vw, 52vw" /><figcaption>01 / FIELD OPERATIONS <span>BENGALURU, INDIA</span></figcaption><FieldFilmButton /></figure><figure className="orbit-field-video"><video controls playsInline preload="none" poster="/field/ooro-bengaluru-auto-01.webp" aria-label="Original OORO field installation footage"><source src="/field/ooro-installation-01.mp4" type="video/mp4" /></video><figcaption><Play size={13} /> THE MAKING OF OORO<span>ORIGINAL FOOTAGE</span></figcaption><p>Building a new medium starts with showing up.</p></figure></div></div></section>
      <section id="campaign-process" className="orbit-section orbit-process"><div className="orbit-shell"><SectionLabel number="07">FROM AN IDEA TO THE STREETS</SectionLabel><h2>A clear path to your campaign.</h2><div className="orbit-process-grid">{[{ title: "Tell us your plan.", text: "Choose your preferred areas, campaign dates and budget." }, { title: "Make it your own.", text: "Share an image or video. We review the creative and campaign fit." }, { title: "Confirm. Then move.", text: "We confirm inventory, pricing and details before you book." }].map((step, index) => <article key={step.title}><span>0{index + 1}</span><h3>{step.title}</h3><p>{step.text}</p></article>)}</div></div></section>
      <MovingRoadSection />
      <section id="plan" className="orbit-finale"><div className="orbit-shell orbit-finale-grid"><div><SectionLabel number="YOUR NEXT MOVE">LET&apos;S GET YOU MOVING</SectionLabel><h2>The city<br />won&apos;t stand still.<br /><span>Neither should<br />your brand.</span></h2><a href="mailto:jay@theooro.com?subject=OORO%20campaign%20enquiry" className="orbit-founder-contact">Talk to the OORO team <ArrowUpRight size={20} /></a></div><Estimator /></div></section>
    </main>
    <div className="orbit-footer-preserved"><Footer logoAsset="original" /></div>
  </div>;
}
