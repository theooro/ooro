import type { Metadata } from "next";
import Link from "next/link";
import { PublicCta, PublicPage, PublicSection } from "@/components/marketing/public-page";
import { ContentFaq } from "@/components/marketing/content-faq";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata(
  "bengaluru-advertising-areas",
  "Advertising Areas in Bengaluru: Koramangala, HSR and More",
  "Plan a Bengaluru advertising brief for Koramangala, HSR Layout, Indiranagar, Whitefield and other areas. OORO confirms eligible screens and availability before booking."
);

const areaGroups = [
  { name: "South Bengaluru", areas: ["Koramangala", "HSR Layout", "BTM Layout", "Jayanagar", "JP Nagar", "Banashankari", "Electronic City"] },
  { name: "East Bengaluru", areas: ["Indiranagar", "Domlur", "Bellandur", "Marathahalli", "Whitefield", "Sarjapur Road", "CV Raman Nagar"] },
  { name: "Central Bengaluru", areas: ["MG Road", "Brigade Road", "Ulsoor", "Shivajinagar", "Vasanth Nagar"] },
  { name: "North Bengaluru", areas: ["Hebbal", "Yelahanka", "Thanisandra", "Manyata area"] },
  { name: "West Bengaluru", areas: ["Malleshwaram", "Rajajinagar", "Vijayanagar", "Nagarbhavi", "Kengeri"] },
];

export default function BengaluruAdvertisingAreasPage() {
  return <PublicPage
    eyebrow="Bengaluru / Area planning"
    title="Plan advertising around the Bengaluru areas your customers use."
    description="Use this guide to turn a Koramangala, HSR Layout, Whitefield or other Bengaluru area preference into a clear advertising brief. OORO checks actual eligible screen inventory before confirming a campaign."
    primaryAction={{ href: "/advertise", label: "Plan a Bengaluru campaign" }}
    secondaryAction={{ href: "/coverage", label: "Review coverage and availability" }}
  >
    <article className="container-ooro max-w-5xl py-14 sm:py-20">
      <nav aria-label="Breadcrumb" className="text-sm text-neutral-600">
        <ol className="flex flex-wrap gap-2"><li><Link href="/">Home</Link></li><li aria-hidden="true">/</li><li><Link href="/bengaluru">Bengaluru advertising</Link></li><li aria-hidden="true">/</li><li aria-current="page">Area planning</li></ol>
      </nav>

      <section className="mt-8 border-y border-black/15 bg-white px-5 py-7 sm:px-8">
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#596944]">Start with an honest availability check</p>
        <h2 className="mt-3 text-2xl font-semibold tracking-tight">A neighborhood in a brief is a preference, not a placement promise.</h2>
        <p className="mt-4 max-w-4xl text-base leading-8 text-neutral-700">Businesses searching for advertising in Koramangala, HSR Layout or elsewhere in Bengaluru should first define the customers they serve and the dates that matter. OORO uses requested areas to understand a campaign brief. The team must confirm eligible screens, schedule and commercial terms before a placement is booked. A neighborhood name does not guarantee that a screen or vehicle will be there.</p>
      </section>

      <section className="mt-12" aria-labelledby="areas-heading">
        <h2 id="areas-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">Bengaluru areas you can mention when planning a campaign</h2>
        <p className="mt-4 max-w-3xl text-base leading-7 text-neutral-700">The examples below are a non-exhaustive way to describe where your customers live, work, travel or visit. They are not OORO coverage zones, a screen-location directory, or evidence of active inventory.</p>
        <div className="mt-7 grid gap-4 sm:grid-cols-2">
          {areaGroups.map((group) => <section key={group.name} className="border border-black/15 bg-white p-5"><h3 className="font-semibold">{group.name}</h3><ul className="mt-3 flex flex-wrap gap-2">{group.areas.map((area) => <li key={area} className="rounded-full border border-black/15 px-3 py-1.5 text-sm text-neutral-700">{area}</li>)}</ul></section>)}
        </div>
        <p className="mt-4 text-sm leading-6 text-neutral-600">Area names are included to help you describe your request. OORO confirms current availability individually; do not treat this list as a route or delivery guarantee.</p>
      </section>

      <PublicSection title="Make an area preference useful to your media plan">
        <div className="grid gap-5 sm:grid-cols-3">
          <div><h3 className="font-semibold">Define the service radius</h3><p className="mt-2 text-sm leading-7 text-neutral-700">Write down where customers can realistically visit, order or receive service. A business serving a few nearby streets may need a different plan from one that delivers across the city.</p></div>
          <div><h3 className="font-semibold">Choose the dates and customer moment</h3><p className="mt-2 text-sm leading-7 text-neutral-700">Explain whether you are opening a location, promoting a time-limited offer or building awareness. Include opening hours and offer terms so the media request can be checked against the real business.</p></div>
          <div><h3 className="font-semibold">Ask what is actually confirmed</h3><p className="mt-2 text-sm leading-7 text-neutral-700">Request the eligible screen count, schedule, campaign state, total terms and reporting definition in writing. Forecasts and area preferences are planning inputs, not proof of delivery.</p></div>
        </div>
      </PublicSection>

      <section className="mt-12 border-t border-black/15 pt-8">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Example briefs for Bengaluru businesses</h2>
        <p className="mt-4 max-w-3xl leading-7 text-neutral-700">These are illustrative prompts, not client results or confirmed OORO placements. Replace the details with your actual offer and ask the operator to confirm inventory.</p>
        <ul className="mt-5 grid gap-4 sm:grid-cols-2">
          <li className="border border-black/15 bg-white p-5"><h3 className="font-semibold">A Koramangala café</h3><p className="mt-2 text-sm leading-7 text-neutral-700">“We want nearby customers to discover our weekday breakfast menu from 10–24 January. Our next step is to view the menu. Please confirm any eligible screens, dates and total cost before booking.”</p></li>
          <li className="border border-black/15 bg-white p-5"><h3 className="font-semibold">An HSR Layout clinic</h3><p className="mt-2 text-sm leading-7 text-neutral-700">“We are introducing a new service and want people to read eligibility details before contacting us. Please review the wording and confirm whether inventory can be scheduled for our requested dates.”</p></li>
          <li className="border border-black/15 bg-white p-5"><h3 className="font-semibold">A Whitefield retailer</h3><p className="mt-2 text-sm leading-7 text-neutral-700">“We have a location launch and a mobile landing page. Our preferred area is Whitefield, but we understand that preference does not guarantee a route or placement. Please share what can be confirmed.”</p></li>
          <li className="border border-black/15 bg-white p-5"><h3 className="font-semibold">A Bengaluru startup</h3><p className="mt-2 text-sm leading-7 text-neutral-700">“We have one product message, a reviewed creative and a public destination URL. We want to understand the eligible screen format, dates, approval steps and the playback evidence available.”</p></li>
        </ul>
      </section>

      <PublicSection title="Creative marketing and screen advertising are different services">
        <p>Businesses looking for creative marketing in Bengaluru may be comparing brand strategy, social media management, design production or advertising placements. OORO&apos;s current offering is passenger-facing digital advertising on eligible screens inside autos and cabs. This site provides screen-ad planning guidance, but does not claim to be a full-service creative or digital marketing agency. A campaign request should clearly separate media cost from any artwork or production service.</p>
        <p className="mt-5">For help preparing one clear screen message, read the <Link className="underline underline-offset-4" href="/guides/creative-marketing-bengaluru-screen-ad-guide">Bengaluru screen-ad creative guide</Link>. For media scope, see <Link className="underline underline-offset-4" href="/digital-advertising-bengaluru">DOOH advertising in Bengaluru</Link> and <Link className="underline underline-offset-4" href="/auto-advertising-cost-bengaluru">campaign pricing and planning</Link>.</p>
      </PublicSection>

      <section className="mt-12 border-t border-black/15 pt-8">
        <h2 className="text-2xl font-semibold tracking-tight">Request an availability review</h2>
        <p className="mt-4 max-w-3xl leading-7 text-neutral-700">Include your business, preferred areas, dates, objective, draft creative and budget. OORO will need to confirm eligible inventory and terms before the campaign can be treated as booked.</p>
        <div className="mt-6 flex flex-wrap gap-4"><PublicCta href="/advertise">Plan an advertising campaign</PublicCta><Link href="/coverage" className="inline-flex min-h-12 items-center rounded-[8px] border border-black px-5 py-3.5 text-sm font-medium">How OORO checks coverage</Link></div>
      </section>

      <ContentFaq title="Bengaluru advertising area questions" items={[
        { question: "Can OORO guarantee advertising in Koramangala or HSR Layout?", answer: "No. You can request preferred areas, but OORO must confirm eligible inventory and campaign terms. The area list is not a coverage map or route promise." },
        { question: "Does OORO offer creative marketing services in Bengaluru?", answer: "OORO's listed product is passenger-facing digital advertising on screens inside eligible autos and cabs. This page and its creative guide are planning resources, not an offer of full-service agency or design services." },
        { question: "Which neighborhoods can I include in a campaign brief?", answer: "You can describe any relevant Bengaluru service area. The examples on this page are non-exhaustive; the requested area does not prove that OORO currently has eligible screens there." },
        { question: "What should I verify before I pay for advertising?", answer: "Ask for written confirmation of eligible screens, dates, campaign approval, funding and terms, plus a clear description of what delivery evidence will be available." },
      ]} />
    </article>
  </PublicPage>;
}
