import type { Metadata } from "next";
import { OoroHome } from "@/components/marketing/landing/ooro-home";
import { siteUrl } from "@/lib/site";
import { getVehicleAssets } from "@/components/studio/vehicle-assets.server";
import { NoScriptFallback } from "@/components/studio/no-script-fallback";

export const metadata: Metadata = {
  title: { absolute: "Auto & Cab Screen Advertising in Bengaluru | OORO" },
  description: "Your next customer could be in the next auto. OORO helps Bengaluru businesses and brands plan advertising on passenger-facing digital screens inside auto-rickshaws. Availability is confirmed before booking.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Auto & Cab Screen Advertising in Bengaluru | OORO",
    description: "Digital advertising inside everyday auto journeys. Built in Bengaluru, with real-world operations and a clear campaign process.",
    url: "/",
    type: "website",
    images: [{ url: "/ooro-social-preview.png", width: 1200, height: 630, alt: "OORO advertising inside Bengaluru auto-rickshaws" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Auto & Cab Screen Advertising in Bengaluru | OORO",
    description: "Put your brand in front of passengers during everyday auto journeys.",
    images: ["/ooro-social-preview.png"],
  },
};

export default function Home() {
  const structuredData = {
    "@context": "https://schema.org", "@type": "WebPage", "@id": `${siteUrl}/#webpage`,
    name: "OORO passenger-screen advertising in Bengaluru", url: `${siteUrl}/`, inLanguage: "en-IN",
    isPartOf: { "@id": `${siteUrl}/#website` }, about: { "@id": `${siteUrl}/#organization` },
    mainEntity: {
      "@type": "Service", name: "OORO passenger-screen advertising",
      serviceType: "Digital advertising inside auto-rickshaws and cabs",
      provider: { "@id": `${siteUrl}/#organization` }, areaServed: { "@type": "City", name: "Bengaluru" },
    },
  };
  return <><NoScriptFallback scope="home" /><OoroHome assets={getVehicleAssets()} /><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} /></>;
}
