import {marketFor,oldAreaPath} from "../../data/seo/india-geo-registry";
import Link from "next/link";
import { cities, getLocalities, type City, type Locality } from "@/src/data/seo/locations-registry";
import { formats, industries } from "@/src/data/seo/catalog";
export function OoroLocalLinkGraph({ city, locality }: { city?: City; locality?: Locality }) {
  const adjacent = city ? getLocalities(city.slug).filter(area => !locality || locality.nearbyLocalitySlugs.includes(area.slug)) : [];
  const groups = [
    ...(adjacent.length ? [{ title: locality ? "Related locality planning guides" : `${city!.name} locality guides`, links: adjacent.map(area => ({ name: area.name, path: oldAreaPath(area.citySlug,area.slug) })) }] : []),
    { title: "City planning hubs", links: cities.map(item => ({ name: `${item.name}${item.status === "ACTIVE_PILOT" ? " — request review" : " — waitlist"}`, path: marketFor(item.slug)!.path })) },
    { title: "Advertising formats", links: formats.map(item => ({ name: item.name, path: `/formats/${item.slug}` })) },
    { title: "Industry briefs", links: industries.map(item => ({ name: item.name, path: `/industries/${item.slug}` })) },
    { title: "Evidence and planning tools", links: [{ name: "DOOH cost calculator", path: "/tools/dooh-cost-calculator" }, { name: "Campaign brief builder", path: "/tools/campaign-brief-builder" }, { name: "Field journal", path: "/field-journal" }, { name: "Measurement methodology", path: "/methodology" }, { name: "OORO founders", path: "/founders" }, { name: "Fleet partnerships", path: "/partners/fleets" }] },
  ];
  return <nav aria-label="Related OORO planning guides" className="container-ooro border-t border-black/15 py-14"><h2 className="text-2xl font-semibold">Continue planning</h2><p className="mt-3 text-sm leading-6 text-neutral-600">Related geography is editorial context, not a map of operating vehicle routes. Expansion cities are waitlists.</p><div className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">{groups.map(group => <div key={group.title}><h3 className="text-base font-semibold">{group.title}</h3><ul className={group.links.length > 10 ? "mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-1" : "mt-3 space-y-2"}>{group.links.map(link => <li key={link.path}><Link className="inline-flex min-h-11 items-center text-sm underline decoration-black/30 underline-offset-4 hover:decoration-black focus-visible:outline-2 focus-visible:outline-offset-2" prefetch={false} href={link.path}>{link.name}</Link></li>)}</ul></div>)}</div></nav>;
}
