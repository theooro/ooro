import Link from "next/link";
import type { CityHub } from "@/src/data/seo/city-hubs";
import { industries } from "@/src/data/seo/catalog";
import { getLocalities, localityPath, type City } from "@/src/data/seo/locations-registry";
import { units } from "@/src/data/seo/admin-hierarchy";
import { PricingNote } from "./PricingNote";

const heading = "text-2xl font-semibold";
/** A short directory in place of the full ward tables, which live on the /india pages. */
export function CityDirectory({ city }: { city: City }) {
  const regions = units.get(city.slug)?.children.filter((u) => u.path.startsWith("/india/")) ?? [];
  return <section className="container-ooro pb-14">
    <h2 className={heading}>{city.name} neighbourhood guides</h2>
    <ul className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{getLocalities(city.slug).map((area) => <li key={area.slug}><Link className="font-semibold underline underline-offset-4" href={localityPath(area)}>{area.name}</Link><span className="block text-sm leading-6 text-neutral-600">{area.recommendedUseCases.join(", ")}</span></li>)}</ul>
    {regions.length > 0 && <p className="mt-6 leading-8">Administrative areas and ward search: {regions.map((u, i) => <span key={u.slug}>{i > 0 && " · "}<Link className="underline underline-offset-4" href={u.path}>{u.name}</Link></span>)}</p>}
  </section>;
}
export function CityHubSections({ city, hub }: { city: City; hub: CityHub }) {
  const live = city.status === "ACTIVE_PILOT";
  const steps = live
    ? ["Send your destination, preferred areas, dates, budget and creative.", "OORO reviews the creative and checks which screens are eligible.", "Screens, dates and terms are confirmed in writing.", "Approved media is scheduled, and playback and QR results are reported."]
    : [`Register interest with the ${city.name} places and season you have in mind.`, "OORO records the request while it assesses demand.", "Nothing is booked or charged while the city is on the waitlist.", "If operations are confirmed, the usual review and confirmation steps follow."];
  return <>
    <section className="container-ooro pb-14">
      <h2 className={heading}>{live ? "Service availability" : "Waitlist status"}</h2>
      <p className="mt-4 max-w-3xl leading-8 text-neutral-700">{hub.availability}</p>
      <h2 className={`mt-10 ${heading}`}>{live ? "Local advertising opportunities" : "Where a future brief could start"}</h2>
      <div className="mt-6 grid gap-6 md:grid-cols-3">{hub.opportunities.map((o) => <div key={o.heading}><h3 className="font-semibold">{o.heading}</h3><p className="mt-3 leading-7 text-neutral-700">{o.body}</p></div>)}</div>
      <h2 className={`mt-10 ${heading}`}>Business categories</h2>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2">{hub.categories.map((c) => { const item = industries.find((i) => i.slug === c.industry)!; return <li key={c.industry} className="leading-7"><Link className="font-semibold underline underline-offset-4" href={`/industries/${item.slug}`}>{item.name}</Link> — {c.why}</li>; })}</ul>
      <h2 className={`mt-10 ${heading}`}>{live ? "How booking works" : "How the waitlist works"}</h2>
      <ol className="mt-5 max-w-3xl list-decimal space-y-3 pl-5 leading-7 text-neutral-700">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
      <Link className="mt-6 inline-flex min-h-12 items-center rounded-lg bg-black px-5 font-semibold text-white" href={live ? "/advertise" : `/tools/campaign-brief-builder?city=${city.slug}`}>{live ? `Plan a ${city.name} campaign` : `Join the ${city.name} waitlist`}</Link>
    </section>
    <PricingNote city={city.name} live={live} />
  </>;
}
