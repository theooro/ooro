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
      "@id": organizationId,
      name: "OORO",
      alternateName: [
        "Ooro",
        "Ooro mobility",
        "OORO advertising",
        "OORO mobility advertising",
      ],
      url: siteUrl,
      sameAs: ["https://www.linkedin.com/company/ooro-a/"],
      logo: `${siteUrl}/ooro-mark-3d.png`,
      description:
        "Mobility AdTech developing passenger-facing digital advertising screens inside autos and cabs, starting in Bengaluru.",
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
      areaServed: ooroCities
        .filter((c) => c.status === "active")
        .map((c) => ({
          "@type": "City",
          name: c.name,
          geo: {
            "@type": "GeoCoordinates",
            latitude: c.latitude,
            longitude: c.longitude,
          },
          containedInPlace: { "@type": "State", name: c.state },
        })),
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
      itemListElement: [{ name: "Home", path: "/" }, ...input.crumbs].map(
        (item, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: item.name,
          item: `${siteUrl}${item.path}`,
        }),
      ),
    },
  ];
  // Waitlisted markets have planning information, not an offered local service.
  if (input.service && (!input.city || input.city.status === "ACTIVE_PILOT"))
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

import type { Guide } from "./onpage-engine";
import type { content } from "./onpage-engine";
import { ooroCities } from "../../../components/marketing/city-data";
import { admin, type AdminUnit } from "../../data/seo/admin-hierarchy";
export function regionalGraph(guide: Guide, copy: ReturnType<typeof content>) {
  const { path } = guide;
  const graph = pageGraph({
    path,
    title: copy.headline,
    description: copy.answer,
    faqs: copy.faqs,
    crumbs: copy.crumbs,
  });
  return connectPlaces(
    graph,
    admin.byPath.get(path) ?? admin.bySlug.get("india")!,
    path,
    copy.headline,
    copy.availability,
  );
}
export function connectPlaces(
  graph: ReturnType<typeof pageGraph>,
  unit: AdminUnit,
  path: string,
  title: string,
  description: string,
) {
  const nodes = graph["@graph"],
    url = siteUrl + path;
  let id = "";
  for (const part of admin.lineage(unit)) {
    const curId = siteUrl + part.path + "#place";
    const type =
      part.level === "COUNTRY"
        ? "Country"
        : part.level === "STATE"
          ? "State"
          : part.level.startsWith("TOWN")
            ? "City"
            : part.planningGroup ||
                ["LOCALITY", "CORRIDOR"].includes(part.level)
              ? "Place"
              : "AdministrativeArea";
    nodes.push({
      "@type": type,
      "@id": curId,
      name: part.name,
      ...(id ? { containedInPlace: { "@id": id } } : {}),
      ...(part.coordinates
        ? { geo: { "@type": "GeoCoordinates", ...part.coordinates } }
        : {}),
      ...(part.lgdCode || part.censusCode
        ? {
            identifier: [
              part.lgdCode && "LGD " + part.lgdCode,
              part.censusCode && "Census " + part.censusCode,
            ].filter(Boolean),
          }
        : {}),
    });
    id = curId;
  }
  const serviceId = url + "#service";
  Object.assign(nodes[0], {
    breadcrumb: { "@id": url + "#breadcrumbs" },
    spatialCoverage: { "@id": id },
    mainEntity: { "@id": serviceId },
    ...(nodes.some((n) => n["@type"] === "FAQPage")
      ? { hasPart: { "@id": url + "#faq" } }
      : {}),
  });
  nodes.push({
    "@type": "Service",
    "@id": serviceId,
    url,
    name: title + " campaign planning",
    provider: { "@id": organizationId },
    brand: { "@id": siteUrl + "/#brand" },
    serviceType: [
      "AdvertisingService",
      "DOOH campaign planning",
      "Commute ads",
      "Mobility ads",
    ],
    description,
    areaServed: [{ "@id": id }],
  });
  return graph;
}
