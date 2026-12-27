"use client";
import Link from "next/link";
import { useState } from "react";
import { cities, getCity, getLocalities } from "@/src/data/seo/locations-registry";
import { calculatePlanning } from "@/src/lib/seo/estimator";
const control = "mt-2 block min-h-12 w-full rounded-lg border border-black/20 bg-white px-3 text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black";
export function DoohEstimator({ citySlug = "bengaluru", localitySlug = "", geoLabel, unit, format, compact = false }: { citySlug?: string; localitySlug?: string; /** A place outside the city registry; replaces the city and locality selects. */ geoLabel?: string; unit?: string; format?: string; /** Inside another page: keep the controls, drop the explanatory copy. */ compact?: boolean }) {
  const [selectedCity, setCity] = useState(getCity(citySlug)?.slug ?? "bengaluru");
  const [selectedArea, setArea] = useState(localitySlug);
  const [screens, setScreens] = useState("10"); const [days, setDays] = useState("14"); const [budget, setBudget] = useState("5000");
  const city = getCity(selectedCity)!;
  const scenario = calculatePlanning({ screens: Number(screens), days: Number(days), budget: Number(budget) });
  const brief = new URLSearchParams({ ...(geoLabel ? (unit ? { unit } : {}) : { city: selectedCity, ...(selectedArea ? { area: selectedArea } : {}) }), screens: String(scenario.screens), days: String(scenario.days), budget: String(scenario.budget) });
  return <section aria-labelledby="dooh-estimator-heading" className="grid gap-8 border-y border-black/15 py-8 md:grid-cols-2 md:gap-12">
    <div><h2 id="dooh-estimator-heading" className="text-2xl font-semibold">Quick budget & opportunity estimator{format ? ` · ${format}` : ""}</h2>{!compact && <p className="mt-3 text-sm leading-6 text-neutral-700">An illustrative scenario using OORO’s published planning benchmark: 12 rides × 2 passengers per vehicle-day. This is not unique reach, measured impressions, available screens or a media rate.</p>}
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {geoLabel ? <p className="text-sm font-medium sm:col-span-2">Planning for {geoLabel}</p> : <>
        <label className="text-sm font-medium">City<select className={control} value={selectedCity} onChange={e => { setCity(e.target.value); setArea(""); }}>{cities.map(item => <option key={item.slug} value={item.slug}>{item.name}{item.status !== "ACTIVE_PILOT" ? " — waitlist" : " — request review"}</option>)}</select></label>
        <label className="text-sm font-medium">Preferred locality<select className={control} value={selectedArea} onChange={e => setArea(e.target.value)}><option value="">Discuss a catchment</option>{getLocalities(selectedCity).map(area => <option value={area.slug} key={area.slug}>{area.name}</option>)}</select></label>
        </>}
        <label className="text-sm font-medium">Hypothetical screens<input className={control} type="number" min={1} max={1000} value={screens} onChange={e => setScreens(e.target.value)} /></label>
        <label className="text-sm font-medium">Campaign days<input className={control} type="number" min={1} max={365} value={days} onChange={e => setDays(e.target.value)} /></label>
        <label className="text-sm font-medium sm:col-span-2">Planning budget (₹)<input className={control} type="number" min={500} max={10000000} step={500} value={budget} onChange={e => setBudget(e.target.value)} /></label>
      </div>
    </div>
    <div className="rounded-xl bg-[#101210] p-6 text-white sm:p-8"><h3 className="text-xl font-semibold">Illustrative planning scenario</h3><div aria-live="polite" aria-atomic="true"><p className="mt-6 text-3xl font-semibold">{scenario.modelledOpportunities.toLocaleString("en-IN")}</p><p className="mt-2 text-sm text-neutral-200">Modelled passenger opportunities, including possible repeat passengers.</p>{!compact && <p className="mt-4 text-sm leading-6 text-neutral-300">{scenario.screens} hypothetical screens × {scenario.days} days = {scenario.screenDays.toLocaleString("en-IN")} screen-days. Your budget allocation is ₹{Math.round(scenario.budgetPerDay).toLocaleString("en-IN")} per day; it does not buy this scenario.</p>}</div>
      {compact ? <p className="mt-4 text-sm text-neutral-300">Modelled from 12 rides × 2 passengers per auto-day. Not a quote.</p> : <p className="mt-5 text-sm leading-6 text-neutral-300">{geoLabel ? `OORO has no confirmed inventory in ${geoLabel}.` : city.status === "ACTIVE_PILOT" ? "OORO checks Bengaluru inventory for each request." : `${city.name} is an expansion waitlist, without confirmed inventory.`} Utilisation, passengers, uptime and vehicle movement change outcomes. No ROI, price, unique reach or delivery guarantee is calculated.</p>}
      {geoLabel && !unit ? <Link className="mt-6 inline-flex min-h-12 items-center underline underline-offset-4" href="/contact">Contact OORO about this market</Link> : <Link className="mt-6 inline-flex min-h-12 items-center rounded-lg bg-[#b5d42d] px-5 py-3 font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white" href={`/tools/campaign-brief-builder?${brief}`}>Build this campaign brief</Link>}
      {!compact && <Link className="mt-5 block text-sm underline underline-offset-4" href="/methodology">Read the benchmark and proof-of-play methodology</Link>}
    </div>
  </section>;
}
