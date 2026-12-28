import {lineage,units} from "../../data/seo/admin-hierarchy"
import { CityDirectory, CityHubSections } from "./CityHubSections";
import { cityHubs } from "@/src/data/seo/city-hubs";
import { localityGuide } from "@/src/data/seo/locality-guides";
import Link from "next/link";
import { MIN_SELF_SERVE_BUDGET_RUPEES } from "@/lib/campaign-policy";
import { availabilityNotice, cityPath, localityPath, type City, type Locality } from "@/src/data/seo/locations-registry";
import { pageGraph, type Faq } from "@/src/lib/seo/schema-factory";
import { SeoPage } from "./SeoPage";
import { OoroLocalLinkGraph } from "./OoroLocalLinkGraph";
export function locationCopy(city: City, locality?: Locality) {
  const place = locality ? `${locality.name}, ${city.name}` : city.name;
  return { title: locality ? `Ads in ${place}` : `OOH & DOOH advertising in ${city.name}`, description: `Plan passenger-facing auto-rickshaw screen advertising ${city.status === "ACTIVE_PILOT" ? "requests" : "for future availability"} in ${place}. ${city.status === "ACTIVE_PILOT" ? "Inventory checked per request; preferred areas are not guaranteed routes." : "Expansion waitlist; no inventory or launch date confirmed."}` };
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
/** 40-60 words for every city and locality; the test suite counts them. */
export function locationAnswer(city: City, locality?: Locality): string {
  const place = locality ? `${locality.name}, ${city.name}` : city.name;
  return city.status === "ACTIVE_PILOT"
    ? `OORO plans advertising on passenger screens inside auto-rickshaws for ${place}. Standard pricing is ₹59 per auto per day, about ₹2.46 per modelled passenger session, with a 30-day minimum. Screens, dates and terms are confirmed per request; a preferred area does not fix a route.`
    : `${place} is on OORO's expansion waitlist for passenger screens inside auto-rickshaws. No screens, routes or launch date are confirmed there today. You can register a preferred area, dates and budget so the team can assess demand; an enquiry is not a booking or a reservation.`;
}
export function LocationPage({ city, locality }: { city: City; locality?: Locality }) {
  const copy = locationCopy(city, locality); const path = locality ? localityPath(locality) : cityPath(city);
  const hub = locality ? undefined : cityHubs[city.slug];
  const guide = locality ? localityGuide(city.slug, locality.slug) : undefined;
  const generic = locationFaqs(city, locality);
  // generic[2] is the route question, which every locality keeps.
  const faqs = hub ? hub.faqs : guide ? [generic[2], ...guide.faqs] : generic;
  const unit=units.get(locality?.slug??city.slug)!
  const crumbs=lineage(unit)
  const graph = pageGraph({ path, ...copy, crumbs,unit, city, locality, faqs, service: true });
  return <SeoPage answer={locationAnswer(city, locality)} waitlist={city.status !== "ACTIVE_PILOT"} estimator={{ citySlug: city.slug, localitySlug: locality?.slug }} comparison={!locality} crumbs={crumbs} path={path} {...copy} eyebrow={city.status === "ACTIVE_PILOT" ? "Launch market / Request review" : "Expansion / Waitlist planning guide"} faqs={faqs} graph={graph}>
    <section className="container-ooro py-12"><h2 className="text-2xl font-semibold">Availability before assumptions</h2><p className="mt-4 max-w-4xl rounded-xl border border-black/20 bg-white p-6 text-base leading-7" role="note">{availabilityNotice(city)}</p><div className="mt-10 grid gap-10 md:grid-cols-2"><div><h2 className="text-2xl font-semibold">{locality ? `Planning around ${locality.name}` : `${city.name} planning context`}</h2><p className="mt-4 text-base leading-8 text-neutral-700">{locality?.commuterProfile ?? city.context}</p><p className="mt-4 text-base leading-8 text-neutral-700">{locality?.planningAdvice ?? city.planningAdvice}</p></div><div><h2 className="text-2xl font-semibold">{locality ? "Useful brief inputs" : "What your campaign brief needs"}</h2>{locality && <><h3 className="mt-4 font-semibold">Geographic references</h3><p className="mt-2 leading-7 text-neutral-700">{locality.keyLandmarks.join(" · ")}</p><h3 className="mt-5 font-semibold">Use cases to evaluate</h3><ul className="mt-2 list-disc space-y-2 pl-5 text-neutral-700">{locality.recommendedUseCases.map(use => <li key={use}>{use}</li>)}</ul></>}{!guide && <p className="mt-4 leading-7 text-neutral-700">Provide the destination, objective, dates, creative language and mobile next step. Traffic congestion is not a measured exposure time; locality descriptions are planning context rather than audience research.</p>}<a className="mt-4 inline-block text-sm underline underline-offset-4" href={city.source.url} rel="noopener noreferrer" target="_blank">{city.source.label}</a><p className="mt-2 text-xs text-neutral-600">Public geographic context; no transit-operator affiliation or media rights are implied.</p></div></div></section>
    {hub && <CityHubSections city={city} hub={hub} />}
    {!locality && <CityDirectory city={city} />}
    {locality && guide && <section className="container-ooro pb-14">{[
      [`Who advertising near ${locality.name} suits`, guide.fits],
      ["An illustrative brief", guide.brief],
      ["Message and language", guide.message],
      ["Before you book", guide.check],
    ].map(([title, body]) => <div key={title}><h2 className="mt-8 text-2xl font-semibold">{title}</h2><p className="mt-4 max-w-3xl leading-8 text-neutral-700">{body}</p></div>)}</section>}
    <div className="container-ooro pb-12"><Link className="mt-6 inline-flex min-h-11 items-center underline underline-offset-4" href={`/tools/campaign-brief-builder?city=${city.slug}${locality ? `&area=${locality.slug}` : ""}`}>{city.status === "ACTIVE_PILOT" ? "Prepare a campaign request" : "Prepare an expansion enquiry"}</Link></div><OoroLocalLinkGraph city={locality ? city : undefined} locality={locality} />
  </SeoPage>;
}
