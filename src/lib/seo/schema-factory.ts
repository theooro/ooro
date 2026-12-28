import { lineage, type AdminUnit } from "../../data/seo/admin-hierarchy";
import { siteUrl } from "@/lib/site";
import { founders } from "@/src/data/seo/catalog";
import type { City, Locality } from "@/src/data/seo/locations-registry";
export interface Faq {
  question: string;
  answer: string;
}
export const organizationId = `${siteUrl}/#organization`;
export const personId = (slug: string) => `${siteUrl}/founders/${slug}#person`;
export function organizationGraph() {
  return [
    {
      "@type": "Organization",
      sameAs: ["https://www.linkedin.com/company/ooro-a/"],
      "@id": organizationId,
      name: "OORO",
      alternateName: [
        "Ooro",
        "Ooro mobility",
        "OORO advertising",
        "OORO mobility advertising",
      ],
      url: siteUrl,
      logo: `${siteUrl}/ooro-mark-3d.png`,
      description:
        "Mobility AdTech developing passenger-facing digital advertising screens inside auto-rickshaws, starting in Bengaluru. Cab screens are upcoming.",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Bengaluru",
        addressRegion: "Karnataka",
        addressCountry: "IN",
      },
      founder: founders.map((person) => ({ "@id": personId(person.slug) })),
      knowsAbout: [
        "Digital Out-of-Home Advertising",
        "Mobility AdTech",
        "In-Vehicle Digital Displays",
        "Transit Media",
      ],
      areaServed: { "@type": "City", name: "Bengaluru" },
      brand: { "@id": `${siteUrl}/#brand` },
    },
    {
      "@type": "Brand",
      "@id": `${siteUrl}/#brand`,
      name: "OORO",
      url: siteUrl,
      logo: `${siteUrl}/ooro-mark-3d.png`,
    },
    ...founders.map((person) => ({
      "@type": "Person",
      "@id": personId(person.slug),
      name: person.name,
      jobTitle: person.role,
      description: person.focus,
      url: `${siteUrl}/founders/${person.slug}`,
      worksFor: { "@id": organizationId },
      ...(person.sameAs.length ? { sameAs: person.sameAs } : {}),
    })),
  ];
}
export function pageGraph(input: {
  unit?: AdminUnit;
  path: string;
  title: string;
  description: string;
  crumbs: readonly { name: string; path: string }[];
  faqs?: readonly Faq[];
  city?: City;
  locality?: Locality;
  service?: boolean;
  founderSlug?: string;
}) {
  const url = `${siteUrl}${input.path}`;
  const pageId = `${url}#webpage`;
  const graph: Record<string, unknown>[] = [
    {
      "@type": input.founderSlug ? "ProfilePage" : "WebPage",
      "@id": pageId,
      url,
      name: input.title,
      description: input.description,
      isPartOf: { "@id": `${siteUrl}/#website` },
      about: { "@id": organizationId },
      inLanguage: "en-IN",
      ...(input.founderSlug
        ? { mainEntity: { "@id": personId(input.founderSlug) } }
        : {}),
    },
    {
      "@type": "BreadcrumbList",
      "@id": `${url}#breadcrumbs`,
      itemListElement: (input.unit
        ? input.crumbs
        : [{ name: "Home", path: "/" }, ...input.crumbs]
      ).map((item, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: item.name,
        item: `${siteUrl}${item.path}`,
      })),
    },
  ];
  // Use the Schema.org Service type with an explicit planning scope.
  if (input.unit) {
    const areaServed = lineage(input.unit).reduce<Record<string, unknown>>(
      (parent, u, i) => ({
        "@type":
          u.level === "COUNTRY"
            ? "Country"
            : u.level === "STATE"
              ? "State"
              : u.level.startsWith("TOWN")
                ? "City"
                : ["LOCALITY", "CORRIDOR"].includes(u.level)
                  ? "Place"
                  : "AdministrativeArea",
        name: u.name,
        url: siteUrl + u.path,
        ...(i ? { containedInPlace: parent } : {}),
        ...(u.geo ? { geo: { "@type": "GeoCoordinates", ...u.geo } } : {}),
        identifier: u.lgdCode ?? u.censusCode,
      }),
      {},
    );
    graph.push({
      "@type": "Service",
      "@id": url + "#service",
      serviceType: "AdvertisingService",
      name: input.title,
      areaServed,
      provider: { "@id": organizationId },
      description:
        "Campaign planning enquiries only. Local inventory requires confirmation.",
    });
  } else if (
    input.service &&
    (!input.city || input.city.status === "ACTIVE_PILOT")
  )
    graph.push({
      "@type": "Service",
      "@id": `${url}#service`,
      name: input.title,
      serviceType: "Passenger-facing mobility digital advertising",
      provider: { "@id": organizationId },
      url,
      description:
        "Campaign requests are subject to eligible inventory, creative review and confirmed terms. Preferred areas are not guaranteed routes.",
      ...(input.city
        ? {
            areaServed: {
              "@type": input.locality ? "Place" : "City",
              name: input.locality
                ? `${input.locality.name}, ${input.city.name}`
                : input.city.name,
              containedInPlace: {
                "@type": "AdministrativeArea",
                name: input.locality?.state ?? input.city.state,
              },
            },
          }
        : {}),
    });
  if (input.faqs?.length)
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      mainEntity: input.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: { "@type": "Answer", text: faq.answer },
      })),
    });
  return { "@context": "https://schema.org", "@graph": graph };
}
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
