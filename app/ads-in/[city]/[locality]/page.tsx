export const dynamicParams = false;
import { notFound, permanentRedirect } from "next/navigation";
import { getCity, getLocality, localities, localityPath } from "@/src/data/seo/locations-registry";
import { adminIndexGate } from "@/src/lib/seo/admin-index-gate";
import { units } from "@/src/data/seo/admin-hierarchy";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { LocationPage, locationCopy } from "@/src/components/seo/LocationPage";
type Props = { params: Promise<{ city: string; locality: string }> };
export function generateStaticParams() { return localities.map(area => ({ city: area.citySlug, locality: area.slug })); }
export async function generateMetadata({ params }: Props) { const { city: slug, locality: areaSlug } = await params; const city = getCity(slug); const area = city && getLocality(city.slug, areaSlug); if (!city || !area) return {}; const copy = locationCopy(city, area); return seoMetadata(localityPath(area), copy.title, copy.description, adminIndexGate(units.get(area.slug)!).index); }
export default async function Page({ params }: Props) { const { city: slug, locality: areaSlug } = await params; const city = getCity(slug); const area = city && getLocality(city.slug, areaSlug); if (!city || !area) notFound(); if (slug !== city.slug || areaSlug !== area.slug) permanentRedirect(localityPath(area)); return <LocationPage city={city} locality={area} />; }
