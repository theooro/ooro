export const dynamicParams = false;
import { notFound, permanentRedirect } from "next/navigation";
import { formats, formatAliases } from "@/src/data/seo/catalog";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { OfferingPage } from "@/src/components/seo/OfferingPage";
type Props = { params: Promise<{ format: string }> };
export function generateStaticParams() { return formats.map(item => ({ format: item.slug })); }
export async function generateMetadata({ params }: Props) { const { format: slug } = await params; const item = formats.find(item => item.slug === (formatAliases[slug] ?? slug)); return item ? seoMetadata(`/formats/${item.slug}`, item.name + " campaign planning", item.description) : {}; }
export default async function Page({ params }: Props) { const { format: slug } = await params; const item = formats.find(item => item.slug === (formatAliases[slug] ?? slug)); if (!item) notFound(); if (slug !== item.slug) permanentRedirect(`/formats/${item.slug}`); return <OfferingPage kind="formats" item={item} />; }
