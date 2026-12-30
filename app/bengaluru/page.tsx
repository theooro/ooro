import type { Metadata } from "next";
import Link from "next/link";
import { PublicPage, PublicSection, PublicCta } from "@/components/marketing/public-page";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata("bengaluru", "Ads in Bengaluru for Local Businesses", "Plan ads in Bengaluru on OORO's passenger-facing digital screens inside auto-rickshaws. Explore campaign planning and availability confirmation before booking.");
export default function BengaluruPage() {
 return <PublicPage eyebrow="Bengaluru / Mobility advertising" title="Reach customers on the move in Bengaluru." description="OORO helps businesses and brands request advertising placements on digital screens inside auto-rickshaws. Our Bengaluru network is the initial launch focus, and live screen availability is confirmed for every campaign." primaryAction={{ href: "/advertise", label: "Plan a Bengaluru campaign" }} secondaryAction={{ href: "/coverage", label: "Review coverage" }}>
 <PublicSection title="Advertising that moves through the city">
 <p>Businesses comparing ads in Bengaluru can request passenger-facing digital advertising on eligible screens inside auto-rickshaws. Share the customer context, dates, budget and creative direction; OORO reviews the request and confirms eligible inventory and terms before booking. This is a physical media placement, not a search-ad, social-media or full-service creative-marketing package.</p>
 <p className="mt-5">You can mention areas such as Koramangala, HSR Layout, BTM Layout, Jayanagar, Indiranagar, Bellandur, Marathahalli, Whitefield, MG Road, Hebbal or Electronic City in your brief. These are examples of advertiser preferences—not proof of current screen coverage, a particular route or audience.</p>
 <p className="mt-5">Use the <Link className="underline underline-offset-4" href="/bengaluru-advertising-areas">Bengaluru advertising area guide</Link> to shape a request, and the <Link className="underline underline-offset-4" href="/guides/creative-marketing-bengaluru-screen-ad-guide">screen-ad creative planning guide</Link> to prepare one concise message.</p>
 </PublicSection>
 <PublicSection title="From request to verified delivery">
 <ol className="list-decimal space-y-3 pl-6"><li>Submit a campaign brief with your target Bengaluru areas and budget.</li><li>Share image or video artwork for review.</li><li>OORO checks eligible screens, approval, funding and delivery authorization.</li><li>Review playback reporting and QR engagement where supported. A campaign assignment alone is not proof of play.</li></ol>
 <div className="mt-8"><PublicCta href="/advertise">Plan Bengaluru advertising</PublicCta></div>
 <p className="mt-6 text-sm">For campaign questions, <Link className="underline underline-offset-4" href="/about">meet OORO&apos;s founders and team</Link>.</p>
 </PublicSection>
 <PublicSection title="Explore advertising formats and planning">
  <p className="mb-6 max-w-3xl text-neutral-700">If you are comparing digital ads in Bengaluru, start with the placement and the evidence you need. OORO focuses on passenger-facing screens inside eligible autos; it does not sell search ads, social campaigns or billboard space.</p>
  <ul className="grid gap-3 sm:grid-cols-2">{[["DOOH advertising in Bengaluru: auto-rickshaw screens", "/digital-advertising-bengaluru"], ["Upcoming cab screen advertising", "/cab-advertising-bengaluru"], ["OOH vs DOOH: choosing a format", "/guides/digital-vs-outdoor-advertising"], ["Auto-rickshaw advertising", "/auto-rickshaw-advertising-bangalore"], ["Outdoor advertising options", "/outdoor-advertising-bengaluru"], ["Advertising for small businesses", "/small-business-advertising-bangalore"], ["Auto advertising costs and planning", "/auto-advertising-cost-bengaluru"], ["DOOH and social ads", "/guides/dooh-vs-social-ads-bengaluru"], ["How DOOH measurement works", "/guides/dooh-campaign-roi-measurement"], ["Advertising guides", "/guides"]].map(([label, href]) => <li key={href}><Link href={href} className="flex min-h-14 items-center justify-between border-b border-black/15 py-3 font-medium underline-offset-4 hover:underline">{label}<span aria-hidden="true">↗</span></Link></li>)}</ul>
 </PublicSection>
 </PublicPage>;
}
