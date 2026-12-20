export const dynamicParams = false;
import { notFound, permanentRedirect } from "next/navigation";
import { cities, getCity, cityPath } from "@/src/data/seo/locations-registry";
import { adminIndexGate } from "@/src/lib/seo/admin-index-gate";
import { units } from "@/src/data/seo/admin-hierarchy";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { LocationPage, locationCopy } from "@/src/components/seo/LocationPage";
type Props = { params: Promise<{ city: string }> };
export function generateStaticParams() { return cities.map(city => ({ city: city.slug })); }
export async function generateMetadata({ params }: Props) { const { city: slug } = await params; const city = getCity(slug); if (!city) return {}; const copy = locationCopy(city); return seoMetadata(cityPath(city), copy.title, copy.description, adminIndexGate(units.get(city.slug)!).index); }
export default async function Page({ params }: Props) { const { city: slug } = await params; const city = getCity(slug); if (!city) notFound(); if (slug !== city.slug) permanentRedirect(cityPath(city)); return <LocationPage city={city} />; }
