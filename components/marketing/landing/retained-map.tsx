"use client";

import { useRef, useState, type PointerEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, MapPin, Plus, Minus, RotateCcw } from "lucide-react";
import "./retained-map.css";

// Neighborhood examples already published at /bengaluru; positions are schematic.
const routes = [
  { name: "Indiranagar", x: 650, y: 165, note: "A neighborhood discovery concept for cafés, retail and everyday essentials." },
  { name: "Koramangala", x: 445, y: 425, note: "An illustrative creative for food, fitness and neighborhood businesses." },
  { name: "Marathahalli", x: 790, y: 320, note: "A local brand introduction designed around everyday journeys." },
  { name: "BTM Layout", x: 300, y: 560, note: "An illustrative campaign preference for local shops and services." },
];

export function RetainedMap() {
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
  return <section id="network" className="calm-section calm-network" aria-labelledby="orbit-network-title"><div className="calm-shell">
    <div className="calm-section-heading"><div><p className="calm-section-id">NETWORK / ILLUSTRATIVE PLANNING</p><h2 id="orbit-network-title">Neighborhoods.<br /><span>Connected by movement.</span></h2></div><p className="calm-section-aside">Start with the Bengaluru areas that matter to your business. These are planning examples; OORO confirms eligible vehicles and screens for each campaign.</p></div>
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

