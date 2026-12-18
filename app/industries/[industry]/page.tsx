export const dynamicParams = false;
import { notFound, permanentRedirect } from "next/navigation";
import { industries, industryAliases } from "@/src/data/seo/catalog";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { OfferingPage } from "@/src/components/seo/OfferingPage";
type Props = { params: Promise<{ industry: string }> };
export function generateStaticParams() { return industries.map(item => ({ industry: item.slug })); }
export async function generateMetadata({ params }: Props) { const { industry: slug } = await params; const item = industries.find(item => item.slug === (industryAliases[slug] ?? slug)); return item ? seoMetadata(`/industries/${item.slug}`, item.name + " campaign planning", item.description) : {}; }
export default async function Page({ params }: Props) { const { industry: slug } = await params; const item = industries.find(item => item.slug === (industryAliases[slug] ?? slug)); if (!item) notFound(); if (slug !== item.slug) permanentRedirect(`/industries/${item.slug}`); return <OfferingPage kind="industries" item={item} />; }
