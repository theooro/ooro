import {lineage,units} from "../../data/seo/admin-hierarchy"
import {AdminCoverage} from "./AdminCoverage"
import Link from "next/link";
import { MIN_SELF_SERVE_BUDGET_RUPEES } from "@/lib/campaign-policy";
import { availabilityNotice, cityPath, localityPath, type City, type Locality } from "@/src/data/seo/locations-registry";
import { pageGraph, type Faq } from "@/src/lib/seo/schema-factory";
import { SeoPage } from "./SeoPage";
import { DoohEstimator } from "./DoohEstimator";
import { OoroLocalLinkGraph } from "./OoroLocalLinkGraph";
export function locationCopy(city: City, locality?: Locality) {
  const place = locality ? `${locality.name}, ${city.name}` : city.name;
  return { title: locality ? `Ads in ${place}` : `OOH & DOOH advertising in ${city.name}`, description: `Plan passenger-facing auto and cab screen advertising ${city.status === "ACTIVE_PILOT" ? "requests" : "for future availability"} in ${place}. ${city.status === "ACTIVE_PILOT" ? "Inventory checked per request; preferred areas are not guaranteed routes." : "Expansion waitlist; no inventory or launch date confirmed."}` };
}
export function locationFaqs(city: City, locality?: Locality): readonly Faq[] {
  const place = locality?.name ?? city.name;
  return [
    { question: `Can I book OORO screens in ${place} now?`, answer: availabilityNotice(city) },
    { question: `What does advertising in ${place} cost?`, answer: `Indicative Standard base pricing is ₹59 per auto per day and Premium+ is ₹69, as listed in the campaign planner. These are not locality-specific inventory quotes. The ₹${MIN_SELF_SERVE_BUDGET_RUPEES} planning entry point is an input minimum, not a screen rental price or availability promise. Request a quote with dates, preferred areas and creative requirements.` },
    { question: `Can I guarantee a route through ${place}?`, answer: `No. ${locality ? `${locality.keyLandmarks.join(" and ")} are geographic references. ` : ""}Vehicles move and eligible inventory varies. Area preferences are reviewed with OORO; this page does not promise fixed routes, continuous presence or passenger demographics.` },
    { question: "What do proof-of-play and GPS evidence establish?", answer: "Playback records describe creative, screen, time, duration and success or failure where supported. Device location and health may be available. These records do not verify passenger attention, unique viewers or sales; passenger opportunities are modelled separately." },
    { question: "Which creative specifications and screen minimum apply?", answer: "Confirm the assigned hardware, safe area, media duration, file limits and eligible screen allocation with OORO before production. This guide does not publish a universal minimum fleet size or guarantee access to a particular screen." },
  ];
}
export function LocationPage({ city, locality }: { city: City; locality?: Locality }) {
  const copy = locationCopy(city, locality); const path = locality ? localityPath(locality) : cityPath(city); const faqs = locationFaqs(city, locality);
  const unit=units.get(locality?.slug??city.slug)!
  const crumbs=lineage(unit)
  const graph = pageGraph({ path, ...copy, crumbs,unit, city, locality, faqs, service: true });
  return <SeoPage crumbs={crumbs} path={path} {...copy} eyebrow={city.status === "ACTIVE_PILOT" ? "Launch market / Request review" : "Expansion / Waitlist planning guide"} faqs={faqs} graph={graph}>
    <section className="container-ooro py-12"><h2 className="text-2xl font-semibold">Availability before assumptions</h2><p className="mt-4 max-w-4xl rounded-xl border border-black/20 bg-white p-6 text-base leading-7" role="note">{availabilityNotice(city)}</p><div className="mt-10 grid gap-10 md:grid-cols-2"><div><h2 className="text-2xl font-semibold">{locality ? `Planning around ${locality.name}` : `${city.name} planning context`}</h2><p className="mt-4 text-base leading-8 text-neutral-700">{locality?.commuterProfile ?? city.context}</p><p className="mt-4 text-base leading-8 text-neutral-700">{locality?.planningAdvice ?? city.planningAdvice}</p></div><div><h2 className="text-2xl font-semibold">{locality ? "Useful brief inputs" : "What your campaign brief needs"}</h2>{locality && <><h3 className="mt-4 font-semibold">Geographic references</h3><p className="mt-2 leading-7 text-neutral-700">{locality.keyLandmarks.join(" · ")}</p><h3 className="mt-5 font-semibold">Use cases to evaluate</h3><ul className="mt-2 list-disc space-y-2 pl-5 text-neutral-700">{locality.recommendedUseCases.map(use => <li key={use}>{use}</li>)}</ul></>}<p className="mt-4 leading-7 text-neutral-700">Provide the destination, objective, dates, creative language and mobile next step. Traffic congestion is not a measured exposure time; locality descriptions are planning context rather than audience research.</p><a className="mt-4 inline-block text-sm underline underline-offset-4" href={city.source.url} rel="noopener noreferrer" target="_blank">{city.source.label}</a><p className="mt-2 text-xs text-neutral-600">Public geographic context; no transit-operator affiliation or media rights are implied.</p></div></div></section>
    {!locality && <AdminCoverage unit={unit}/> }
    {!locality && <section className="container-ooro pb-14"><h2 className="text-2xl font-semibold">Compare the channel, then ask about evidence</h2><div className="mt-6 overflow-x-auto rounded-xl border border-black/20" role="region" aria-label="Advertising channel comparison" tabIndex={0}><table className="w-full min-w-[660px] border-collapse text-left text-sm"><caption className="p-4 text-left text-sm text-neutral-600">Planning distinctions, not a ranking or a claim about a competitor’s performance.</caption><thead className="bg-[#e4e8d6]"><tr>{["Channel", "Placement and creative", "Buying and measurement questions"].map(value => <th className="p-4" scope="col" key={value}>{value}</th>)}</tr></thead><tbody>{[
      ["OORO mobility DOOH", "Digital creative inside eligible autos and cabs; no printed flex creative required for this screen format.", "₹500 planning input minimum, not a rate. Confirm inventory and price. Playback evidence is distinct from modelled passenger opportunities."],
      ["Static hoardings / billboards", "Fixed outdoor placement; production and installation requirements depend on the operator.", "Ask about site permissions, visibility, production costs and how audience estimates are derived."],
      ["Bus shelter advertising", "A fixed waiting-area context, subject to the operator’s format and permissions.", "Ask about exact sites, creative requirements and the evidence supporting exposure estimates."],
      ["Meta / Google online ads", "Online placements bought through the respective platform, with platform-specific creative options.", "Review objectives, auction costs, consent, platform reporting and advertiser-side conversions."],
    ].map(row => <tr className="border-t border-black/15 align-top" key={row[0]}><th scope="row" className="p-4 font-semibold">{row[0]}</th><td className="p-4 leading-6">{row[1]}</td><td className="p-4 leading-6">{row[2]}</td></tr>)}</tbody></table></div></section>}
    <div className="container-ooro pb-12"><DoohEstimator citySlug={city.slug} localitySlug={locality?.slug} /><Link className="mt-6 inline-flex min-h-11 items-center underline underline-offset-4" href={`/tools/campaign-brief-builder?city=${city.slug}${locality ? `&area=${locality.slug}` : ""}`}>{city.status === "ACTIVE_PILOT" ? "Prepare a campaign request" : "Prepare an expansion enquiry"}</Link></div><OoroLocalLinkGraph city={city} locality={locality} />
  </SeoPage>;
}
