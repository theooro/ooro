import {ThemeSelector} from "@/components/themes/selector";
import Link from "next/link";
import { Brand } from "@/components/brand";
import { StudioClient } from "@/components/studio/studio-client";
import { getVehicleAssets } from "@/components/studio/vehicle-assets.server";
import { NoScriptFallback } from "@/components/studio/no-script-fallback";
import { pageMetadata, breadcrumbJsonLd } from "@/lib/seo";
import { siteUrl } from "@/lib/site";
import "@/components/studio/studio.css";

export const metadata = pageMetadata("studio", "Vehicle Branding Studio", "Explore OORO auto-rickshaw advertising concepts, plus an upcoming cab concept, in 3D. Preview passenger-screen creatives and exterior placements, then prepare a campaign brief.");

export default function StudioPage() {
  const graph = {
    "@context": "https://schema.org", "@graph": [
      { "@type": "WebPage", "@id": `${siteUrl}/studio#webpage`, url: `${siteUrl}/studio`, name: "OORO Vehicle Branding Studio", description: "An interactive configuration tool for auto-rickshaw advertising concepts and an upcoming cab concept.", isPartOf: { "@id": `${siteUrl}/#website` }, about: { "@id": `${siteUrl}/#organization` } },
      breadcrumbJsonLd([{ name: "OORO", path: "/" }, { name: "Vehicle studio", path: "/studio" }]),
    ],
  };
  return <div className="vehicle-studio">
    <NoScriptFallback scope="studio" />
    <a className="studio-skip" href="#studio-main">Skip to studio</a>
    <header className="studio-header"><Brand dark /><ThemeSelector/><nav aria-label="Studio navigation"><Link href="/">OORO home</Link><Link href="/advertise">Plan a campaign ↗</Link></nav></header>
    <main id="studio-main">
      <div className="studio-intro"><div><p className="studio-kicker">OORO / CREATIVE STUDIO · See your brand inside the ride.</p><h1>Your brand.<br /><span>In the real world.</span></h1></div><p>Explore passenger screens and exterior branding on an auto-rickshaw, or preview the upcoming city cab. Shape a concept. Bring a clearer brief to your next campaign.</p></div>
      <StudioClient assets={getVehicleAssets()} />
      <noscript><p className="studio-noscript">The interactive preview needs JavaScript and WebGL. You can still <a href="/tools/campaign-brief-builder">prepare a campaign brief</a> or <a href="/advertise">request campaign planning</a>. Availability and vehicle placements require confirmation.</p></noscript>
      <section className="studio-explainer" aria-labelledby="studio-details"><h2 id="studio-details">From concept to campaign.</h2><div><p><strong>Passenger-first displays.</strong> Preview image or video creative on a screen mounted inside the cabin. This is a dimensional concept, not an installation specification.</p><p><strong>Exterior surfaces.</strong> Explore side, rear and roof branding preferences. Vehicle suitability, operator consent, placement permissions and production dimensions must be reviewed before booking.</p><p><strong>A useful starting point.</strong> Export a PNG and your configuration notes, or take your selected surfaces to the campaign brief builder. This tool does not quote prices, calculate reach or reserve inventory.</p></div></section>
    </main>
    <footer className="studio-footer"><Brand dark /><p>Built for a clearer conversation.</p><nav aria-label="Studio footer"><Link href="/methodology">Methodology</Link><Link href="/coverage">Coverage</Link><Link href="/privacy">Privacy</Link><Link href="/contact">Contact</Link></nav></footer>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(graph).replace(/</g, "\\u003c") }} />
  </div>;
}
