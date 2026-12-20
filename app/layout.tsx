import type { Metadata } from "next";
import { siteUrl } from "@/lib/site";
import "./globals.css";
import "@/components/themes/themes.css";
import { organizationGraph, serializeJsonLd } from "@/src/lib/seo/schema-factory";

const siteName = "OORO";
const siteDescription = "OORO is an advertising technology company building a digital advertising network inside auto-rickshaws, starting in Bengaluru, India. OORO helps businesses showcase their brands to passengers through connected digital displays and is developing software to manage and measure offline advertising campaigns.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  icons: { icon: [{ url: "/favicon.ico" }, { url: "/favicon-32.png", sizes: "32x32", type: "image/png" }], shortcut: "/favicon.ico", apple: "/apple-touch-icon.png" },
  title: { default: "OORO | Digital advertising in autos and cabs in Bengaluru", template: "%s | OORO" },
  description: siteDescription,
  publisher: "OORO",
  openGraph: { title: "OORO | Smart mobility advertising in India", description: siteDescription, type: "website", url: "/", siteName, locale: "en_IN", images: [{ url: "/ooro-social-preview.png", width: 1200, height: 630, alt: "OORO advertising that moves through Bengaluru" }] },
  twitter: { card: "summary_large_image", title: "OORO | Smart mobility advertising in India", description: siteDescription, images: ["/ooro-social-preview.png"] },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 } },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      ...organizationGraph(),

      { "@type": "WebSite", "@id": `${siteUrl}/#website`, url: siteUrl, name: siteName, alternateName: "Ooro", description: siteDescription, publisher: { "@id": `${siteUrl}/#organization` }, inLanguage: "en-IN" },
    ],
  };
  return <html lang="en" data-theme="creative" suppressHydrationWarning><body><script dangerouslySetInnerHTML={{__html:`try{const t=localStorage.getItem("ooro-theme");if(["light","dark","sketch","creative"].includes(t))document.documentElement.dataset.theme=t}catch{}`}} />{children}<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}/></body></html>;
}
